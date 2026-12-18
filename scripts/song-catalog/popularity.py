"""Listen counts from ListenBrainz (CC0), by MusicBrainz ID.

Uses the public popularity endpoints, 1000 IDs per request, and waits when the
rate limit says so. Answers are cached in a TSV per kind, so a rerun only asks
for IDs it hasn't seen.
"""
import json
import os
import sys
import time
import urllib.error
import urllib.request
from concurrent.futures import ThreadPoolExecutor

API = "https://api.listenbrainz.org/1/popularity"
BATCH = 1000
WORKERS = 4  # stays under the API's 30 requests per 10 seconds


def _post(kind, ids):
    body = json.dumps({f"{kind}_mbids": ids}).encode()
    request = urllib.request.Request(f"{API}/{kind}", data=body, headers={
        "Content-Type": "application/json", "User-Agent": "karaoke-party-catalog/1"})
    for attempt in range(6):
        try:
            with urllib.request.urlopen(request, timeout=120) as response:
                rows = json.load(response)
                if response.headers.get("X-RateLimit-Remaining") == "0":
                    time.sleep(int(response.headers.get("X-RateLimit-Reset-In") or 5) + 1)
                return rows
        except (urllib.error.URLError, TimeoutError) as error:
            wait = 10 * (attempt + 1)
            if isinstance(error, urllib.error.HTTPError) and error.code == 429:
                wait = int(error.headers.get("X-RateLimit-Reset-In") or 10) + 1
            elif attempt == 5:
                raise
            print(f"{kind}: {error}; waiting {wait}s", file=sys.stderr)
            time.sleep(wait)
    raise RuntimeError(f"ListenBrainz {kind} popularity kept failing")


def listens(kind, ids, cache):
    """{mbid: (listen_count, user_count)} for kind 'artist' or 'recording'."""
    path = os.path.join(cache, f"listenbrainz-{kind}.tsv")
    known = {}
    if os.path.exists(path):
        with open(path) as f:
            for line in f:
                mbid, count, users = line.rstrip("\n").split("\t")
                known[mbid] = (int(count), int(users))
    missing = [i for i in dict.fromkeys(ids) if i not in known]
    batches = [missing[i:i + BATCH] for i in range(0, len(missing), BATCH)]
    with open(path, "a") as out, ThreadPoolExecutor(WORKERS) as pool:
        answered = pool.map(lambda batch: (batch, _post(kind, batch)), batches)
        for done, (batch, rows) in enumerate(answered):
            answers = {row[f"{kind}_mbid"]: row for row in rows}
            for mbid in batch:
                row = answers.get(mbid) or {}
                value = (int(row.get("total_listen_count") or 0),
                         int(row.get("total_user_count") or 0))
                known[mbid] = value
                out.write(f"{mbid}\t{value[0]}\t{value[1]}\n")
            if done % 50 == 0:
                print(f"{kind}: {done * BATCH + len(batch)}/{len(missing)}", file=sys.stderr)
    return {i: known[i] for i in ids}
