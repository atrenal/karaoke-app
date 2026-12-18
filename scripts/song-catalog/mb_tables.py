"""Reads the MusicBrainz core tables the catalog needs from a Parquet mirror.

Source: https://huggingface.co/datasets/tompipe/musicbrainz, the MusicBrainz
PostgreSQL dump as Parquet, one folder per table. Only CC0 core tables are read
(no tags, ratings or other supplementary data), and only the columns listed
below. Range requests on this repository pull far more than the columns
asked for, so each Parquet file is downloaded whole (about 6.6 GB in all), cut
down to its columns and deleted. The cut tables stay in the cache folder, so a
second run downloads nothing.
"""
import os
import sys
from concurrent.futures import ThreadPoolExecutor

import pyarrow as pa
import pyarrow.parquet as pq
from huggingface_hub import HfFileSystem, hf_hub_download

REPO = "datasets/tompipe/musicbrainz"
# MusicBrainz dump 20261216-002810. --mb-revision main takes the latest.
REVISION = "bca4ae7021dba7ffb5d02a43b16c99919d260bfb"

TABLES = {
    "recording": ["id", "gid", "name", "artist_credit", "length", "video"],
    "track": ["recording", "medium"],
    "medium": ["id", "release"],
    "release": ["id", "name", "release_group", "language"],
    "release_group_meta": ["id", "first_release_date_year"],
    "artist": ["id", "gid", "name"],
    "artist_credit": ["id", "name"],
    "artist_credit_name": ["artist_credit", "position", "artist"],
    "l_recording_work": ["entity0", "entity1"],
    "work_language": ["work", "language"],
    "language": ["id", "iso_code_1", "iso_code_3"],
}


def _read(path, columns, revision, folder):
    name = path.split("/data/", 1)[1]
    for attempt in range(4):
        try:
            local = hf_hub_download(REPO.split("/", 1)[1], f"data/{name}", repo_type="dataset",
                                    revision=revision, local_dir=os.path.join(folder, "download"))
            break
        except Exception as error:  # flaky network: retry a few times
            if attempt == 3:
                raise
            print(f"retry {name}: {error}", file=sys.stderr)
    table = pq.read_table(local, columns=columns)
    os.remove(local)
    return table


def fetch(cache, revision=REVISION, only=None):
    """Saves each table as <cache>/mb-<revision>/<table>.parquet; returns the folder."""
    folder = os.path.join(cache, f"mb-{revision[:12]}")
    os.makedirs(folder, exist_ok=True)
    fs = HfFileSystem()
    for table, columns in TABLES.items():
        if only and table not in only:
            continue
        target = os.path.join(folder, f"{table}.parquet")
        if os.path.exists(target):
            continue
        shards = sorted(x["name"] for x in fs.ls(f"{REPO}@{revision}/data/{table}", detail=True)
                        if x["name"].endswith(".parquet"))
        print(f"reading {table}: {len(shards)} parts, {columns}", file=sys.stderr)
        with ThreadPoolExecutor(max_workers=4) as pool:
            parts = list(pool.map(lambda shard: _read(shard, columns, revision, folder), shards))
        pq.write_table(pa.concat_tables(parts), target + ".part")
        os.replace(target + ".part", target)
    return folder


if __name__ == "__main__":
    print(fetch(sys.argv[1] if len(sys.argv) > 1 else ".song-catalog-work",
                only=sys.argv[2:] or None))
