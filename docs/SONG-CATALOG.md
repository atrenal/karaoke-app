# Song catalog

Guests browse popular songs by language (English, Japanese, Korean, Filipino and
more) and decade, or search them by title or artist, from the phone's song search.
Picking a song looks for a karaoke video of it on YouTube; with no YouTube search on
the party, the phone links to YouTube's search page so the guest can paste a link.
The host can switch the catalog off for guests under Party settings.

## Files

The catalog is a tab-separated text file with a header row, most popular first:

| Column       | Meaning                                                          |
| ------------ | ---------------------------------------------------------------- |
| `id`         | MusicBrainz recording MBID                                       |
| `title`      | Song title                                                       |
| `artist`     | Artist credit, as MusicBrainz writes it                          |
| `year`       | Year of the song's earliest release                              |
| `duration`   | Length in seconds                                                |
| `language`   | ISO 639-1 code (`en`, `ja`, `ko`...), `fil` for Filipino/Tagalog |
| `popularity` | ListenBrainz listeners on a log scale, 0–100                     |
| `genres`     | Empty in the CC0 build (MusicBrainz tags aren't CC0)             |
| `album`      | A release the song is on (the earliest one)                      |
| `explicit`   | Always `0` in the CC0 build (MusicBrainz has no such flag)       |

- **Starter:** `catalog/songs.tsv.gz` ships with the app: 92,423 songs (5 MB),
  built by the script below with its default shelves.
- **Bigger:** the same script with `--scale` grows every shelf. Put the file next
  to the party database as `songs.tsv` or `songs.tsv.gz` (`data/` by default,
  `/data` in Docker, the `karaoke-data` volume), or point `SONG_CATALOG` at it, and
  restart. A file there wins over the starter.

When the server starts and the file is new or changed, it indexes the file into
`song-catalog.db` next to the database (`SONG_CATALOG_INDEX`): about 30 seconds and
700 MB of disk for a 3-million-song catalog, in the background. Guests see "still loading"
meanwhile. Searches then take a few milliseconds. A changed file is picked up at
the next restart. A file the server can't use (unreadable, no songs, no `title` and
`artist` columns) leaves the catalog off, or on the last good index; the server log
says why. `/api/songs` is rate limited (90 requests a minute per address).

Picking a song runs a YouTube search for "artist title karaoke" right away, so with
a YouTube API key each pick spends a search from the daily quota (repeats are cached
for a day).

The catalog only finds YouTube videos: with no internet, guests can still browse it
but can't queue from it.

## Building it

`scripts/song-catalog/build_catalog.py` builds the file from two CC0 sources:

- **MusicBrainz core data**, read from
  [tompipe/musicbrainz](https://huggingface.co/datasets/tompipe/musicbrainz) on
  Hugging Face (the MusicBrainz database dump as Parquet, pinned to dump
  20261216-002810). Only core tables are used: recordings, tracks, releases,
  artists, artist credits, works and languages. No tags, ratings or other
  supplementary data, which aren't CC0.
- **ListenBrainz popularity**: the listener count of each recording, from the
  public `/1/popularity` API, joined by recording MBID.

```bash
pip install pyarrow huggingface_hub duckdb pandas
HF_HUB_DISABLE_XET=1 python3 scripts/song-catalog/build_catalog.py --out catalog/songs.tsv
```

A first run downloads about 6.6 GB of Parquet files (each is cut down to the
columns needed and deleted), then asks ListenBrainz about a bit over a million
artists and half a million recordings, about two hours in all. Everything is
cached in `.song-catalog-work/`, so a rerun takes minutes.

It keeps recordings that are:

- first released in 1980 or later (the year of the earliest release);
- sung: the work's lyrics language, or else the releases' language, isn't
  "no linguistic content";
- 1 to 15 minutes long, not marked as a video, and not instrumentals, karaoke or
  backing tracks, remixes, intros, skits or medleys (by title);
- once: the same main artist and title (ignoring "feat.", "Remastered",
  "Live"...) keeps only its most listened recording.

**Language** is the work's lyrics language where MusicBrainz has one (and only
one), else the main artist's usual language: the most common one across the
releases of their songs, so a Japanese or bonus edition doesn't make a song
Japanese. Korean or Japanese writing in
the title wins over an English or missing tag.

**Shelves, not a global top list.** Songs are grouped by language (English,
Japanese, Korean, Filipino, Spanish, Portuguese, Chinese, and one shelf for the
rest) and decade (1980s to 2020s). Each shelf takes its own most listened songs, up
to its size, so a global chart's English songs don't crowd out the rest. Every
shelf has a floor, and the build fails if a shelf comes in below it. For each shelf
the script only asks ListenBrainz about recordings by that shelf's most listened
artists, six per song wanted. The sizes and floors are `SHELVES` and `FLOORS` in
`catalog_rows.py`; the build prints every shelf's count:

| Shelf      | 1980s | 1990s | 2000s | 2010s | 2020s | Floors                     |
| ---------- | ----- | ----- | ----- | ----- | ----- | -------------------------- |
| English    | 9,000 | 9,000 | 9,000 | 9,000 | 9,000 | 3000                       |
| Japanese   | 2,000 | 2,000 | 2,000 | 2,000 | 2,000 | 300                        |
| Korean     | 932   | 1,500 | 1,500 | 1,500 | 1,500 | 20 / 100 / 300 / 600 / 600 |
| Filipino   | 291   | 800   | 800   | 800   | 800   | 20 / 50 / 100 / 150 / 150  |
| Spanish    | 1,500 | 1,500 | 1,500 | 1,500 | 1,500 | 300                        |
| Portuguese | 700   | 700   | 700   | 700   | 700   | 100                        |
| Chinese    | 700   | 700   | 700   | 700   | 700   | 50                         |
| Other      | 2,500 | 2,500 | 2,500 | 2,500 | 2,500 | 500                        |

The starter has 92,423 songs. Korean and Filipino songs from the 1980s are the
thinnest shelves, because few ListenBrainz listeners play them.

## Licensing

Both sources are CC0 (public domain dedication): MusicBrainz core data and
ListenBrainz data. The starter in `catalog/songs.tsv.gz` and the Docker image only
hold data from them, so it can be shipped, forked and reused freely. MusicBrainz
asks commercial users to support the project; that is a request, not a condition.
