#!/usr/bin/env python3
"""Builds the party's song catalog from CC0 data: MusicBrainz + ListenBrainz.

Songs, artists, albums, lengths, years and languages come from the MusicBrainz
core data (CC0; see mb_tables.py). Popularity is the ListenBrainz listener
count of each recording (CC0), joined by recording MBID (see popularity.py).

The catalog is stratified, not a global top list: each language x decade shelf
(see SHELVES in catalog_rows.py) gets its own most-listened songs, so Japanese,
Korean and Filipino songs aren't crowded out by English ones. The build prints
every shelf's count and fails if a shelf is below its floor.

    pip install pyarrow huggingface_hub duckdb pandas
    python3 scripts/song-catalog/build_catalog.py --out catalog/songs.tsv

Language is the work's lyrics language where MusicBrainz has one, else the main
artist's usual language (the most common one across their releases). The year
is the song's earliest release date. Recordings marked as videos, without
lyrics ("zxx"), outside 1-15 minutes, with no listeners, or the same song again
(same main artist and title) are left out. --scale grows every shelf (floors stay), up to --max-mb.
"""
import argparse
import os
import sys

import duckdb
import pandas

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import catalog_rows as rows  # noqa: E402
import mb_tables  # noqa: E402
import popularity  # noqa: E402

POOL = 6  # recordings asked about per song wanted, from the most played artists


def candidates(db, folder):
    for table in mb_tables.TABLES:
        db.execute(f"CREATE OR REPLACE VIEW {table} AS SELECT * FROM "
                   f"read_parquet('{os.path.join(folder, table)}.parquet')")
    db.create_function("app_language", rows.app_language, ["VARCHAR", "VARCHAR"], "VARCHAR")
    db.create_function("song_language", rows.language, ["VARCHAR", "VARCHAR", "VARCHAR"],
                       "VARCHAR", null_handling="special")
    db.create_function("singable", rows.singable, ["VARCHAR", "BIGINT"], "BOOLEAN",
                       null_handling="special")
    db.create_function("shelf", rows.shelf, ["VARCHAR"], "VARCHAR")
    db.execute("""
    CREATE OR REPLACE TEMP TABLE rec AS SELECT id, gid, name, artist_credit,
      CAST(round(length / 1000) AS BIGINT) AS seconds
    FROM recording WHERE NOT coalesce(video, false) AND length BETWEEN 60000 AND 900000;
    CREATE TEMP TABLE rel AS SELECT DISTINCT t.recording, m.release
    FROM track t JOIN medium m ON m.id = t.medium SEMI JOIN rec ON rec.id = t.recording;
    CREATE TEMP TABLE when_where AS SELECT rel.recording,
      min(g.first_release_date_year) AS year,
      arg_min(r.name, coalesce(g.first_release_date_year, 9999)) AS album,
      mode(r.language) AS language
    FROM rel JOIN release r ON r.id = rel.release
    LEFT JOIN release_group_meta g ON g.id = r.release_group GROUP BY rel.recording;
    CREATE TEMP TABLE work_lang AS SELECT w.entity0 AS recording, any_value(l.language) AS language
    FROM l_recording_work w JOIN work_language l ON l.work = w.entity1
    GROUP BY w.entity0 HAVING count(DISTINCT l.language) = 1;
    CREATE TEMP TABLE song AS SELECT rec.gid AS mbid, rec.name AS title,
      ac.name AS artist, a.gid AS artist_mbid, ww.year, rec.seconds, ww.album,
      app_language(wl1.iso_code_1, wl1.iso_code_3) AS work_language,
      app_language(rl1.iso_code_1, rl1.iso_code_3) AS release_language,
      CAST(NULL AS VARCHAR) AS language,
      coalesce(wl1.iso_code_3, rl1.iso_code_3) = 'zxx' AS unsung,
      a.id || '|' || regexp_replace(lower(regexp_replace(rec.name, 'VERSION', '', 'gi')),
                                    '[\\s\\p{P}\\p{S}]+', '', 'g') AS key
    FROM rec JOIN when_where ww ON ww.recording = rec.id
    JOIN artist_credit ac ON ac.id = rec.artist_credit
    JOIN artist_credit_name n ON n.artist_credit = rec.artist_credit AND n.position = 0
    JOIN artist a ON a.id = n.artist
    LEFT JOIN work_lang wl ON wl.recording = rec.id
    LEFT JOIN language wl1 ON wl1.id = wl.language
    LEFT JOIN language rl1 ON rl1.id = ww.language
    WHERE ww.year IS NOT NULL AND singable(rec.name, rec.seconds);
    -- An artist's usual language: Japanese or bonus editions don't make it Japanese.
    CREATE TEMP TABLE artist_lang AS SELECT artist_mbid, mode(release_language) AS language
    FROM song WHERE release_language IS NOT NULL GROUP BY artist_mbid;
    UPDATE song SET language = song_language(work_language, a.language, title)
    FROM artist_lang a WHERE a.artist_mbid = song.artist_mbid;
    UPDATE song SET language = song_language(work_language, NULL, title) WHERE language IS NULL;
    DELETE FROM song WHERE unsung OR language IS NULL;
    -- One row per song (main artist + bare title): its first year and language.
    CREATE TEMP TABLE tune AS SELECT key, any_value(artist_mbid) AS artist_mbid,
      min(year) AS year, arg_min(language, year) AS language
    FROM song GROUP BY key HAVING min(year) >= 1980;
    ALTER TABLE tune ADD COLUMN shelf VARCHAR;
    ALTER TABLE tune ADD COLUMN decade INTEGER;
    UPDATE tune SET shelf = shelf(language), decade = least(year // 10 * 10, 2020);
    """.replace("VERSION", rows.VERSION.pattern.replace("'", "''")))
    return db.execute("SELECT count(*) FROM tune").fetchone()[0]


def pool(db, work, scale):
    """Recordings by each shelf's most played artists: POOL per song wanted."""
    artists = [r[0] for r in db.execute("SELECT DISTINCT artist_mbid FROM tune").fetchall()]
    heard = popularity.listens("artist", artists, work)
    listened = [(k, v[0]) for k, v in heard.items() if v[0] > 0]
    db.register("artist_listens", pandas.DataFrame(listened, columns=["mbid", "listens"]))
    db.register("wanted", pandas.DataFrame([
        (name, d, rows.target(name, d, scale)[0] * POOL)
        for name in rows.SHELVES for d in rows.DECADES], columns=["shelf", "decade", "want"]))
    return [r[0] for r in db.execute("""
    WITH per_artist AS (
      SELECT t.shelf, t.decade, t.artist_mbid, any_value(l.listens) AS listens, count(*) AS n
      FROM tune t JOIN artist_listens l ON l.mbid = t.artist_mbid GROUP BY ALL),
    running AS (SELECT p.*, w.want, sum(n) OVER (PARTITION BY p.shelf, p.decade
                ORDER BY listens DESC, artist_mbid) - n AS before
                FROM per_artist p JOIN wanted w USING (shelf, decade))
    SELECT s.mbid FROM tune t JOIN running r USING (shelf, decade, artist_mbid)
    JOIN song s ON s.key = t.key WHERE r.before < r.want""").fetchall()]


def pick(db, work, mbids, scale):
    """Each song's most listened recording, then each shelf's most listened songs."""
    heard = popularity.listens("recording", mbids, work)
    db.register("pool_ids", pandas.DataFrame({"mbid": mbids}))
    songs = db.execute("""SELECT s.mbid, s.title, s.artist, s.seconds, s.album, s.key,
      t.year, t.language, t.shelf, t.decade
      FROM song s SEMI JOIN pool_ids USING (mbid) JOIN tune t USING (key)""").df()
    songs["users"] = [heard[m][1] for m in songs["mbid"]]
    songs["listens"] = [heard[m][0] for m in songs["mbid"]]
    songs = songs[songs["users"] > 0].sort_values(["users", "listens"], ascending=False)
    songs = songs.drop_duplicates("key")
    chosen, short = [], []
    for name in rows.SHELVES:
        for dec in rows.DECADES:
            want, floor = rows.target(name, dec, scale)
            shelf = songs[(songs["shelf"] == name) & (songs["decade"] == dec)].head(want)
            chosen += shelf.to_dict("records")
            print(f"shelf {name:5} {dec}s: {len(shelf):6} of {want:6} (floor {floor})")
            if len(shelf) < floor:
                short.append(f"{name} {dec}s has {len(shelf)}, floor {floor}")
    return sorted(chosen, key=lambda s: (-s["users"], -s["listens"])), short


def write(out, songs, max_bytes):
    """Writes next to `out`, then renames: a failed run leaves the old file."""
    most = songs[0]["users"] if songs else 0
    temp, size, count = out + ".tmp", 0, 0
    with open(temp, "w", encoding="utf-8", newline="\n") as f:
        for fields in [rows.COLUMNS] + [rows.line(s, most) for s in songs]:
            text = "\t".join(fields) + "\n"
            size += len(text.encode())
            if size > max_bytes:
                break
            f.write(text)
            count += 1
    os.replace(temp, out)
    return count - 1, size


def main():
    args = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    args.add_argument("--out", default="songs.tsv")
    args.add_argument("--work", default=".song-catalog-work")
    args.add_argument("--scale", type=float, default=1.0, help="grow every shelf")
    args.add_argument("--max-mb", type=float, default=1000)
    args.add_argument("--mb-revision", default=mb_tables.REVISION,
                      help="MusicBrainz Parquet commit (default: pinned)")
    opts = args.parse_args()
    os.makedirs(opts.work, exist_ok=True)
    folder = mb_tables.fetch(opts.work, opts.mb_revision)
    db = duckdb.connect(config={"memory_limit": "8GB", "temp_directory": opts.work})
    print(f"candidates: {candidates(db, folder)} songs from 1980 on")
    mbids = pool(db, opts.work, opts.scale)
    print(f"asking ListenBrainz about {len(mbids)} recordings")
    songs, short = pick(db, opts.work, mbids, opts.scale)
    if short:
        sys.exit("shelves below their floor: " + "; ".join(short))
    count, size = write(opts.out, songs, opts.max_mb * 1024 * 1024)
    print(f"{opts.out}: {count} songs, {size / 1024 / 1024:.1f} MB")


if __name__ == "__main__":
    main()
