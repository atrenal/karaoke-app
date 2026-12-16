"""Turns joined Spotify rows into catalog lines: language, filters, de-duplication."""
import json
import re

COLUMNS = ["id", "title", "artist", "year", "duration", "language",
           "popularity", "genres", "album", "explicit"]

ARTIST = re.compile(r"(.+?) \((\d+)\)(?:,|$)")
UNSINGABLE = re.compile(
    r"\b(sleep|white noise|brown noise|rain|meditation|lullaby|classical|"
    r"orchestra|ambient|new age|lo-fi beats|asmr|binaural|study|"
    r"background music|nature sounds|432hz|instrumental)\b", re.I)
NOISE_TITLE = re.compile(
    r"\b(instrumental|karaoke version|backing track|white noise|sleep|"
    r"rain sounds|lullaby|8d audio|sped up|slowed|reverb|nightcore)\b", re.I)
VERSION = re.compile(
    r"\s*(\((feat|ft|with)\.?[^)]*\)|\[[^\]]*\]|\([^)]*(remaster|version|"
    r"live|mix|edit|mono|stereo|from)[^)]*\)|\s-\s.*$)", re.I)

HANGUL = re.compile(r"[\uac00-\ud7af\u1100-\u11ff\u3130-\u318f]")
KANA = re.compile(r"[\u3040-\u30ff\u31f0-\u31ff]")
GENRE_LANGUAGES = [
    ("fil", r"\b(opm|pinoy|tagalog|filipino|p-pop|bisaya|manila)\b"),
    ("ko", r"\b(k-pop|k-rap|k-indie|k-rock|k-ballad|korean|k-r&b|trot)\b"),
    ("ja", r"\b(j-pop|j-rock|j-idol|j-rap|j-indie|anime|japanese|city pop|"
           r"vocaloid|enka|kayokyoku|visual kei|shibuya-kei)\b"),
    ("zh", r"\b(mandopop|cantopop|c-pop|chinese|taiwan|hong kong)\b"),
    ("es", r"\b(latin|latino|reggaeton|spanish|mexican|cumbia|banda|"
           r"corrido|ranchera|salsa|bachata|urbano)\b"),
    ("pt", r"\b(brazilian|sertanejo|mpb|pagode|forro|funk carioca|samba|"
           r"portuguese|arrocha)\b"),
]


def clean(text):
    return re.sub(r"[\t\r\n]+", " ", str(text or "")).strip()


def parse_artists(text):
    """'Lady Gaga (94),Bruno Mars (95)' -> [('Lady Gaga', 94), ...]."""
    return [(m.group(1).strip(), int(m.group(2)))
            for m in ARTIST.finditer(text or "")]


def spoken_language(value):
    """language_of_performance ('["ko","en"]') -> 'ko'; 'zxx' (none) -> ''."""
    try:
        codes = json.loads(value) if value else []
    except ValueError:
        codes = []
    codes = [c for c in codes if c and c != "zxx"]
    if not codes and value and "zxx" in value:
        return ""
    code = codes[0] if codes else None
    return {"tl": "fil", "fil": "fil"}.get(code, code)


def script_language(text):
    if HANGUL.search(text):
        return "ko"
    if KANA.search(text):
        return "ja"
    return None


def guess_language(title, artist, genres):
    text = f"{title} {artist}"
    script = script_language(text)
    if script:
        return script
    joined = " | ".join(genres).lower()
    for code, pattern in GENRE_LANGUAGES:
        if re.search(pattern, joined):
            return code
    return "en" if text.isascii() else "other"


def language(row, title, artist, genres):
    """Spotify's language when it has one. Over its "en": Korean or Japanese
    writing in the title, or Filipino genres (Taglish is often tagged English)."""
    spoken = spoken_language(row.get("language_of_performance"))
    if spoken == "":
        return ""
    if spoken is None:
        return guess_language(title, artist, genres)
    if spoken == "en":
        script = script_language(title)
        if script:
            return script
        if guess_language(title, "", genres) == "fil":
            return "fil"
    return spoken


def song_key(artist, title):
    bare = VERSION.sub("", title) or title
    return re.sub(r"[^\w]+", "", f"{artist}|{bare}".lower())


def song_rows(rows, genre_map):
    """Yields catalog lines (lists of strings), skipping repeats and non-songs."""
    seen = set()
    for row in rows:
        title = clean(row["track_name"])
        artists = parse_artists(row["artists"])
        seconds = round((row.get("duration_ms") or 0) / 1000)
        if not title or not artists or not 60 <= seconds <= 900:
            continue
        if NOISE_TITLE.search(title):
            continue
        genres = []
        for credit in artists:
            genres += [g for g in genre_map.get(credit, []) if g not in genres]
        if any(UNSINGABLE.search(g) for g in genres):
            continue
        artist = clean(", ".join(name for name, _ in artists))
        lang = language(row, title, artist, genres)
        if not lang:
            continue
        key = song_key(artists[0][0], title)
        if key in seen:
            continue
        seen.add(key)
        yield [clean(row["id"]), title, artist, str(row["year"]), str(seconds),
               lang, str(row["tracks_popularity"]),
               ";".join(clean(g) for g in genres[:6]),
               clean(row.get("album_name")),
               "1" if row.get("explicit") else "0"]
