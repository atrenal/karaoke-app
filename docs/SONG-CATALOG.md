# Song catalog

Guests browse popular songs by language (English, Japanese, Korean, Filipino and
more) and decade, or search them by title or artist, from the phone's song search.
Picking a song looks for a karaoke video of it on YouTube; with no YouTube search on
the party, the phone links to YouTube's search page so the guest can paste a link.
The host can switch the catalog off for guests under Party settings.

## Files

The catalog is a tab-separated text file with a header row, most popular first:

| Column       | Meaning                                                  |
| ------------ | -------------------------------------------------------- |
| `id`         | Spotify track id                                         |
| `title`      | Song title                                               |
| `artist`     | Artists, comma-separated                                 |
| `year`       | Release year (of the album it came out on)               |
| `duration`   | Length in seconds                                        |
| `language`   | ISO 639-1 code (`en`, `ja`, `ko`...), `fil` for Filipino |
| `popularity` | Spotify popularity, 0–100 (2025)                         |
| `genres`     | The artists' Spotify genres, `;`-separated               |
| `album`      | Album name                                               |
| `explicit`   | `1` when Spotify marks the song explicit                 |

- **Starter:** `catalog/songs.tsv.gz` ships with the app: the 100,000 most popular
  songs (6 MB).
- **Full:** about 3.4 million songs from 1980 to 2025 (360 MB of text, 190 MB
  gzipped), built with the script below. Put it next to the party database as
  `songs.tsv` or `songs.tsv.gz` (`data/` by default, `/data` in Docker, the
  `karaoke-data` volume), or point `SONG_CATALOG` at it, and restart. A full file
  there wins over the starter.

On first start (and whenever the file changes) the server indexes the file into
`song-catalog.db` next to the database (`SONG_CATALOG_INDEX`): about 30 seconds and
700 MB of disk for the full catalog, in the background. Guests see "still loading"
meanwhile. Searches then take a few milliseconds.

## Building it

`scripts/song-catalog/build_catalog.py` builds the file from
[alpha31476/spotify-metadata-parquet](https://huggingface.co/datasets/alpha31476/spotify-metadata-parquet)
on Hugging Face, a Parquet export of a 2025 crawl of Spotify's metadata (256 million
tracks). It reads only the columns it needs over HTTP, about 10 GB, and takes 15–30
minutes:

```bash
pip install pyarrow huggingface_hub
python3 scripts/song-catalog/build_catalog.py --out songs.tsv
```

It takes the 5.2 million most popular tracks (`--ranking-parts 20`, 262,144 each,
popularity 19 and up) and keeps songs:

- released in 1980 or later (`--min-year`);
- with lyrics: Spotify's language of performance isn't "no linguistic content";
- 1 to 15 minutes long, and not white noise, sleep, study, instrumental or
  karaoke-backing tracks (by title and genre);
- once: the same main artist and title (ignoring "feat.", "Remastered", "Live"...)
  keeps only its most popular release.

Language is Spotify's language of performance. Korean or Japanese writing in the
title wins over an "English" tag, and so do Filipino genres (OPM, Pinoy...), since
Taglish songs are often tagged English. Without Spotify's tag, the language comes
from the title's writing and the artists' genres. The file stops before `--max-mb`
(1000).

The dataset has no license of its own and carries Spotify's metadata; check the
dataset's notice before redistributing the full file.
