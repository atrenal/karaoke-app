#!/usr/bin/env python3
"""Builds the party's song catalog from Spotify metadata on Hugging Face.

Source: https://huggingface.co/datasets/alpha31476/spotify-metadata-parquet
(Parquet export of a 2025 Spotify metadata crawl: 256M tracks with popularity,
artists, genres and language of performance). Only the columns the catalog needs
are read, with HTTP range requests, so a run downloads about 10 GB, not 70.

    pip install pyarrow huggingface_hub
    python3 scripts/song-catalog/build_catalog.py --out songs.tsv

Writes a tab-separated file, most popular first: id, title, artist, year,
duration (seconds), language (ISO 639-1, "fil" for Filipino), popularity
(Spotify, 0-100), genres (;-separated), album, explicit. Songs before
--min-year, without lyrics, outside 1-15 minutes, or the same song again
(same main artist and title) are left out. Stops before --max-mb.
"""
import argparse
import bisect
import os
import re
import sys
from concurrent.futures import ThreadPoolExecutor

import pyarrow as pa
import pyarrow.compute as pc
import pyarrow.parquet as pq
from huggingface_hub import HfFileSystem

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from catalog_rows import COLUMNS, song_rows  # noqa: E402

# Pinned, so a rebuild reads the same data; --revision main takes the latest.
REVISION = "4c86e30f0be01ded0983887a883dd585df671152"
REPO = "datasets/alpha31476/spotify-metadata-parquet"
RANKING = "spotify_tracks_ranking/tracks_ranking"
TRACKS = "spotify_clean/tracks"
FILES = "spotify_clean_track_files/track_files"
fs = HfFileSystem()
OPTS = argparse.Namespace(revision=REVISION, ranking_parts=20, min_year=1980)


def parts(table):
    root = f"{REPO}@{OPTS.revision}/{table}"
    return sorted(x["name"] for x in fs.ls(root, detail=True))


def read(path, columns, keep=None):
    """One Parquet part, only these columns; keep(table) -> mask filters rows."""
    for attempt in range(4):
        try:
            with fs.open(path, block_size=1 << 20) as f:
                table = pq.ParquetFile(f).read(columns=columns)
            return table.filter(keep(table)) if keep else table
        except Exception as error:  # flaky network: retry a few times
            if attempt == 3:
                raise
            print(f"retry {path}: {error}", file=sys.stderr)


def read_all(paths, columns, keep=None, label=""):
    done = 0

    def one(path):
        nonlocal done
        table = read(path, columns, keep)
        done += 1
        if done % 50 == 0:
            print(f"{label}: {done}/{len(paths)} parts", flush=True)
        return table

    with ThreadPoolExecutor(max_workers=12) as pool:
        return pa.concat_tables(pool.map(one, paths))


def cached(work, name, build):
    """Each stage's result, kept per revision and settings, so a rerun resumes."""
    key = f"{OPTS.revision[:12]}-p{OPTS.ranking_parts}-y{OPTS.min_year}"
    path = os.path.join(work, f"{name}-{key}.parquet")
    if not os.path.exists(path):
        pq.write_table(build(), path + ".tmp")
        os.replace(path + ".tmp", path)
    return pq.read_table(path)


def ranking(count, min_year):
    table = read_all(
        parts(RANKING)[:count],
        ["track_rowid", "track_name", "tracks_popularity", "artists",
         "album_name", "album_release_date"],
        label="ranking",
    )
    year = pc.cast(pc.utf8_slice_codeunits(
        pc.fill_null(table["album_release_date"], "0"), 0, 4), pa.int32(),
        safe=False)
    return table.append_column("year", year).filter(
        pc.greater_equal(year, min_year))


def in_range(wanted, column):
    """Rows whose key is wanted. Parts hold sorted key ranges, so only the wanted
    keys between this part's smallest and largest go into the lookup."""
    low, high = pc.min_max(column).values()
    start = bisect.bisect_left(wanted, low.as_py())
    end = bisect.bisect_right(wanted, high.as_py())
    return pc.is_in(column, value_set=pa.array(wanted[start:end],
                                               type=column.type))


def tracks(rowids):
    wanted = sorted(rowids)
    return read_all(
        parts(TRACKS), ["rowid", "id", "duration_ms", "explicit"],
        keep=lambda t: in_range(wanted, t["rowid"]), label="tracks")


def languages(ids):
    """Track files aren't sorted by track id, so each part is checked by set."""
    wanted = set(ids)
    return read_all(
        parts(FILES), ["track_id", "language_of_performance"],
        keep=lambda t: pa.array([i in wanted for i in t["track_id"].to_pylist()]),
        label="languages")


def artist_genres():
    genres = read_all(parts("spotify_clean/artist_genres"),
                      ["artist_rowid", "genre"], label="genres")
    by_artist = genres.group_by("artist_rowid").aggregate([("genre", "list")])
    wanted = by_artist["artist_rowid"]
    artists = read_all(
        parts("spotify_clean/artists"), ["rowid", "name", "popularity"],
        keep=lambda t: pc.is_in(t["rowid"], value_set=wanted), label="artists")
    genre_of = dict(zip(by_artist["artist_rowid"].to_pylist(),
                        by_artist["genre_list"].to_pylist()))
    return pa.table({
        "name": artists["name"],
        "popularity": artists["popularity"],
        "genre_list": [genre_of[r] for r in artists["rowid"].to_pylist()],
    })


def write(out, rows, max_bytes):
    """Writes next to `out`, then renames: a failed run leaves the old file."""
    written, size = 0, 0
    temp = out + ".tmp"
    with open(temp, "w", encoding="utf-8", newline="\n") as f:
        header = "\t".join(COLUMNS) + "\n"
        f.write(header)
        size += len(header.encode())
        for row in rows:
            line = "\t".join(row) + "\n"
            size += len(line.encode())
            if size > max_bytes:
                break
            f.write(line)
            written += 1
    os.replace(temp, out)
    return written, size


def main():
    args = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    args.add_argument("--out", default="songs.tsv")
    args.add_argument("--work", default=".song-catalog-work")
    args.add_argument("--ranking-parts", type=int, default=20,
                      help="262k most popular tracks per part")
    args.add_argument("--min-year", type=int, default=1980)
    args.add_argument("--max-mb", type=float, default=1000)
    args.add_argument("--revision", default=REVISION,
                      help="dataset commit to read (default: pinned)")
    global OPTS
    OPTS = opts = args.parse_args()
    os.makedirs(opts.work, exist_ok=True)

    ranked = cached(opts.work, "ranking",
                    lambda: ranking(opts.ranking_parts, opts.min_year))
    print(f"ranking: {ranked.num_rows} tracks from {opts.min_year}")
    info = cached(opts.work, "tracks",
                  lambda: tracks(ranked["track_rowid"].to_pylist()))
    langs = cached(opts.work, "languages",
                   lambda: languages(info["id"].to_pylist()))
    artists = cached(opts.work, "artists", artist_genres)

    joined = ranked.join(info, "track_rowid", "rowid").join(
        langs, "id", "track_id", join_type="left outer")
    joined = joined.sort_by([("tracks_popularity", "descending"),
                             ("year", "descending")])
    genre_map = {(n, p): g for n, p, g in zip(
        artists["name"].to_pylist(), artists["popularity"].to_pylist(),
        artists["genre_list"].to_pylist())}
    count, size = write(opts.out, song_rows(joined.to_pylist(), genre_map),
                        opts.max_mb * 1024 * 1024)
    print(f"{opts.out}: {count} songs, {size / 1024 / 1024:.1f} MB")


if __name__ == "__main__":
    main()
