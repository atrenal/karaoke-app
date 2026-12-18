"""Catalog rules that don't touch the network: language, filters, shelves, lines."""
import math
import re

COLUMNS = ["id", "title", "artist", "year", "duration", "language",
           "popularity", "genres", "album", "explicit"]

NOISE_TITLE = re.compile(
    r"\b(instrumental|karaoke version|karaoke|backing track|white noise|sleep|"
    r"rain sounds|lullaby|8d audio|sped up|slowed|reverb|nightcore|intro|"
    r"outro|interlude|skit|medley|remix|acapella|a cappella|demo)\b", re.I)
VERSION = re.compile(
    r"\s*(\((feat|ft|with)\.?[^)]*\)|\[[^\]]*\]|\([^)]*(remaster|version|"
    r"live|mix|edit|mono|stereo|from)[^)]*\)|\s-\s.*$)", re.I)
HANGUL = re.compile(r"[\uac00-\ud7af\u1100-\u11ff\u3130-\u318f]")
KANA = re.compile(r"[\u3040-\u30ff\u31f0-\u31ff\uff66-\uff9f]")

# MusicBrainz language codes that aren't a sung language.
NOT_SUNG = {"zxx", "mul", "und", "qaa"}
# ISO 639-3 to what the app shows (639-1, "fil" for Filipino and Tagalog).
SPECIAL = {"tgl": "fil", "fil": "fil"}

DECADES = [1980, 1990, 2000, 2010, 2020]
# Per decade: (songs wanted, floor). A shelf below its floor fails the build.
SHELVES = {
    "en": (9000, 3000),
    "ja": (2000, 300),
    "ko": (1500, 0),
    "fil": (800, 0),
    "es": (1500, 300),
    "pt": (700, 100),
    "zh": (700, 50),
    "other": (2500, 500),
}
# Asian shelves are thin before the 2000s in listening data; floors by decade.
FLOORS = {
    "ko": {1980: 20, 1990: 100, 2000: 300, 2010: 600, 2020: 600},
    "fil": {1980: 20, 1990: 50, 2000: 100, 2010: 150, 2020: 150},
}
FEATURED = {"en", "ja", "ko", "fil", "es", "pt", "zh"}


def clean(text):
    return re.sub(r"[\t\r\n]+", " ", str(text or "")).strip()


def app_language(iso1, iso3):
    """MusicBrainz language row -> catalog code; None when not a sung language."""
    if not iso3 or iso3 in NOT_SUNG:
        return None
    return SPECIAL.get(iso3) or iso1 or iso3


def language(work_lang, artist_lang, title):
    """Work lyrics language first, then the artist's usual release language.
    Korean or Japanese writing in the title beats an English (or missing) tag."""
    lang = work_lang or artist_lang
    if lang in (None, "en"):
        if HANGUL.search(title):
            return "ko"
        if KANA.search(title):
            return "ja"
    return lang


def shelf(lang):
    return lang if lang in FEATURED else "other"


def target(name, decade, scale=1.0):
    wanted, floor = SHELVES[name]
    floor = FLOORS.get(name, {}).get(decade, floor)
    return max(floor, round(wanted * scale)), floor


def decade(year):
    return None if year is None or year < DECADES[0] else min(year // 10 * 10, DECADES[-1])


def singable(title, seconds):
    return bool(title) and seconds is not None and 60 <= seconds <= 900 \
        and not NOISE_TITLE.search(title)


def popularity(users, most):
    """Listeners on a log scale, 0-100 against the most listened song."""
    if users <= 0 or most <= 0:
        return 0
    return max(1, min(100, round(100 * math.log1p(users) / math.log1p(most))))


def line(song, most):
    return [song["mbid"], clean(song["title"]), clean(song["artist"]),
            str(song["year"]), str(song["seconds"]), song["language"],
            str(popularity(song["users"], most)), "", clean(song["album"]), "0"]
