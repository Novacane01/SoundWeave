"""Generate deterministic, ADR-0003-compliant static Demo Mode snapshot.

Builds a 100% synthetic multi-year listening history of iconic real artists,
ingests it into a temporary Personal Store attached to the committed CC0
Open Catalog (`catalog/open_catalog.db.gz`), and exports pre-computed JSON
payloads for all 9 SoundWeave views into `frontend/public/demo/snapshot.json`.

Zero personal data and zero proprietary Deezer/Spotify CDN URLs are persisted:
all artwork references use relative `/api/artwork/image?...` routes and all
30-second Audio Previews resolve ephemerally at runtime via `/api/graph/preview`.
"""

import json
import math
import random
import sys
import tempfile
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple
from urllib.parse import urlencode

ROOT_DIR = Path(__file__).resolve().parents[1]
BACKEND_DIR = ROOT_DIR / "backend"
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from app import analytics as analytics_mod  # noqa: E402
from app import config as config_mod  # noqa: E402
from app import db as db_mod  # noqa: E402
from app import graph as graph_mod  # noqa: E402
from app import home as home_mod  # noqa: E402
from app import ingest as ingest_mod  # noqa: E402
from app import taxonomy as taxonomy_mod  # noqa: E402

OUTPUT_PATH = ROOT_DIR / "frontend" / "public" / "demo" / "snapshot.json"
OUTPUT_PATH_2 = ROOT_DIR / "frontend" / "public" / "demo" / "snapshot-2.json"

DATASET_1_NAME = "Demo Listener 1 · Indie & Electronic (2020–2026)"
DATASET_2_NAME = "Demo Listener 2 · Soul, Jazz & Hip-Hop (2021–2026)"

# Curated synthetic roster: (artist, primary_era_years, genre_hint, [(album, year, [(track, dur_sec), ...])])
CURATED_ROSTER: List[Tuple[str, Tuple[int, int], List[Tuple[str, int, List[Tuple[str, int]]]]]] = [
    (
        "Radiohead",
        (2020, 2026),
        [
            ("In Rainbows", 2007, [("Weird Fishes / Arpeggi", 318), ("Reckoner", 290), ("Nude", 255), ("Jigsaw Falling Into Place", 248)]),
            ("OK Computer", 1997, [("Paranoid Android", 387), ("Let Down", 299), ("No Surprises", 229)]),
            ("Kid A", 2000, [("Everything In Its Right Place", 251), ("Idioteque", 309)]),
        ],
    ),
    (
        "Daft Punk",
        (2021, 2025),
        [
            ("Discovery", 2001, [("Digital Love", 301), ("One More Time", 320), ("Veridis Quo", 345), ("Something About Us", 232)]),
            ("Random Access Memories", 2013, [("Instant Crush", 337), ("Touch", 498), ("Giorgio by Moroder", 544)]),
        ],
    ),
    (
        "Kendrick Lamar",
        (2022, 2026),
        [
            ("To Pimp a Butterfly", 2015, [("Wesley's Theory", 287), ("Alright", 219), ("King Kunta", 234)]),
            ("good kid, m.A.A.d city", 2012, [("Money Trees", 386), ("Sing About Me, I'm Dying of Thirst", 723), ("Bitch, Don't Kill My Vibe", 310)]),
        ],
    ),
    (
        "Tame Impala",
        (2020, 2026),
        [
            ("Currents", 2015, [("Let It Happen", 467), ("The Less I Know The Better", 216), ("New Person, Same Old Mistakes", 363)]),
            ("Lonerism", 2012, [("Apocalypse Dreams", 356), ("Feels Like We Only Go Backwards", 192)]),
        ],
    ),
    (
        "Frank Ocean",
        (2021, 2026),
        [
            ("Blonde", 2016, [("Nights", 307), ("Self Control", 249), ("Pink + White", 184), ("Ivy", 249)]),
            ("Channel Orange", 2012, [("Pyramids", 592), ("Thinkin Bout You", 200)]),
        ],
    ),
    (
        "Miles Davis",
        (2022, 2026),
        [
            ("Kind of Blue", 1959, [("So What", 562), ("Blue in Green", 337), ("Freddie Freeloader", 589)]),
            ("In a Silent Way", 1969, [("Shhh / Peaceful", 1096)]),
        ],
    ),
    (
        "Portishead",
        (2020, 2023),
        [
            ("Dummy", 1994, [("Glory Box", 306), ("Sour Times", 254), ("Roads", 302)]),
            ("Third", 2008, [("The Rip", 269), ("Machine Gun", 284)]),
        ],
    ),
    (
        "MF DOOM",
        (2022, 2025),
        [
            ("MM..FOOD", 2004, [("Rapp Snitch Knishes", 172), ("One Beer", 258), ("Hoe Cakes", 234)]),
            ("Madvillainy", 2004, [("Accordion", 118), ("All Caps", 130)]),
        ],
    ),
    (
        "Talking Heads",
        (2020, 2024),
        [
            ("Remain in Light", 1980, [("Once in a Lifetime", 259), ("Born Under Punches", 349), ("Crosseyed and Painless", 288)]),
            ("Speaking in Tongues", 1983, [("This Must Be the Place", 296), ("Burning Down the House", 241)]),
        ],
    ),
    (
        "Khruangbin",
        (2023, 2026),
        [
            ("Con Todo El Mundo", 2018, [("Maria Tambien", 191), ("August 10", 265), ("Friday Morning", 400)]),
            ("The Universe Smiles Upon You", 2015, [("White Gloves", 218), ("People Everywhere (Still Alive)", 159)]),
        ],
    ),
    (
        "Boards of Canada",
        (2021, 2024),
        [
            ("Music Has the Right to Children", 1998, [("Roygbiv", 151), ("Turquoise Hexagon Sun", 307), ("Aquarius", 358)]),
            ("Geogaddi", 2002, [("Music Is Math", 321), ("Julie and Candy", 330)]),
        ],
    ),
    (
        "Bon Iver",
        (2020, 2023),
        [
            ("For Emma, Forever Ago", 2007, [("Skinny Love", 238), ("Re: Stacks", 401)]),
            ("22, A Million", 2016, [("33 GOD", 213), ("8 (circle)", 309)]),
        ],
    ),
    (
        "Erykah Badu",
        (2023, 2026),
        [
            ("Mama's Gun", 2000, [("Didn't Cha Know", 239), ("Bag Lady", 349), ("Cleva", 225)]),
            ("Baduizm", 1997, [("On & On", 226)]),
        ],
    ),
    (
        "The Strokes",
        (2020, 2022),
        [
            ("Is This It", 2001, [("Someday", 183), ("Hard to Explain", 224), ("Last Nite", 193)]),
            ("The New Abnormal", 2020, [("The Adults Are Talking", 309), ("Ode to the Mets", 351)]),
        ],
    ),
    (
        "Aphex Twin",
        (2021, 2025),
        [
            ("Selected Ambient Works 85-92", 1992, [("Xtal", 294), ("Pulsewidth", 226), ("Ageispolis", 323)]),
            ("Richard D. James Album", 1996, [("Flim", 177), ("4", 217)]),
        ],
    ),
    (
        "Massive Attack",
        (2020, 2024),
        [
            ("Mezzanine", 1998, [("Teardrop", 330), ("Angel", 379), ("Inertia Creeps", 356)]),
        ],
    ),
    (
        "Stevie Wonder",
        (2022, 2026),
        [
            ("Songs in the Key of Life", 1976, [("Sir Duke", 234), ("As", 428), ("Isn't She Lovely", 394)]),
            ("Innervisions", 1973, [("Living for the City", 442), ("Higher Ground", 222)]),
        ],
    ),
    (
        "Bjork",
        (2021, 2025),
        [
            ("Homogenic", 1997, [("Joga", 305), ("Bachelorette", 312), ("Unravel", 197)]),
            ("Vespertine", 2001, [("Hidden Place", 328), ("Pagan Poetry", 314)]),
        ],
    ),
    (
        "LCD Soundsystem",
        (2020, 2025),
        [
            ("Sound of Silver", 2007, [("All My Friends", 457), ("Someone Great", 385)]),
            ("This Is Happening", 2010, [("Dance Yrself Clean", 536), ("Home", 473)]),
        ],
    ),
    (
        "Sade",
        (2023, 2026),
        [
            ("Love Deluxe", 1992, [("No Ordinary Love", 440), ("Kiss of Life", 350), ("Cherish the Day", 334)]),
        ],
    ),
    (
        "Phoebe Bridgers",
        (2020, 2023),
        [
            ("Punisher", 2020, [("Kyoto", 184), ("Motion Sickness", 229), ("I Know the End", 344)]),
        ],
    ),
    (
        "Anderson .Paak",
        (2023, 2026),
        [
            ("Malibu", 2016, [("Come Down", 176), ("The Bird", 217), ("Am I Wrong", 253)]),
        ],
    ),
    (
        "Gorillaz",
        (2020, 2025),
        [
            ("Demon Days", 2005, [("Feel Good Inc.", 222), ("El Manana", 230), ("Dirty Harry", 230)]),
            ("Plastic Beach", 2010, [("On Melancholy Hill", 233), ("Empire Ants", 283)]),
        ],
    ),
    (
        "Fleetwood Mac",
        (2020, 2024),
        [
            ("Rumours", 1977, [("Dreams", 257), ("The Chain", 270), ("Silver Springs", 288)]),
        ],
    ),
    (
        "Nina Simone",
        (2022, 2026),
        [
            ("Pastel Blues", 1965, [("Sinnerman", 622), ("Strange Fruit", 209)]),
            ("I Put a Spell on You", 1965, [("Feeling Good", 174)]),
        ],
    ),
    (
        "Flying Lotus",
        (2021, 2025),
        [
            ("Cosmogramma", 2010, [("Zodiac Shit", 164), ("MmmHmm", 254)]),
            ("You're Dead!", 2014, [("Never Catch Me", 234)]),
        ],
    ),
]

# Intentional artist transition clusters so Transitions Graph has compelling Flow Wings
INTENTIONAL_PAIRS: List[Tuple[str, str]] = [
    ("Radiohead", "Portishead"),
    ("Portishead", "Massive Attack"),
    ("Radiohead", "Bjork"),
    ("Daft Punk", "LCD Soundsystem"),
    ("Daft Punk", "Aphex Twin"),
    ("Aphex Twin", "Boards of Canada"),
    ("Kendrick Lamar", "MF DOOM"),
    ("Kendrick Lamar", "Flying Lotus"),
    ("Flying Lotus", "Miles Davis"),
    ("Frank Ocean", "Erykah Badu"),
    ("Erykah Badu", "Sade"),
    ("Sade", "Stevie Wonder"),
    ("Khruangbin", "Tame Impala"),
    ("Tame Impala", "Gorillaz"),
    ("The Strokes", "Talking Heads"),
    ("Bon Iver", "Phoebe Bridgers"),
    ("Anderson .Paak", "Kendrick Lamar"),
    ("Miles Davis", "Nina Simone"),
]

# Second synthetic persona focused on Soul, Jazz, Hip-Hop & Funk (2021–2026)
CURATED_ROSTER_2: List[Tuple[str, Tuple[int, int], List[Tuple[str, int, List[Tuple[str, int]]]]]] = [
    (
        "Kendrick Lamar",
        (2021, 2026),
        [
            ("To Pimp a Butterfly", 2015, [("Wesley's Theory", 287), ("Alright", 219), ("King Kunta", 234), ("These Walls", 300)]),
            ("good kid, m.A.A.d city", 2012, [("Money Trees", 386), ("Bitch, Don't Kill My Vibe", 310), ("Swimming Pools", 313)]),
        ],
    ),
    (
        "Frank Ocean",
        (2021, 2026),
        [
            ("Blonde", 2016, [("Nights", 307), ("Self Control", 249), ("Pink + White", 184), ("White Ferrari", 248)]),
            ("Channel Orange", 2012, [("Pyramids", 592), ("Thinkin Bout You", 200), ("Lost", 234)]),
        ],
    ),
    (
        "Miles Davis",
        (2021, 2026),
        [
            ("Kind of Blue", 1959, [("So What", 562), ("Blue in Green", 337), ("Freddie Freeloader", 589)]),
            ("In a Silent Way", 1969, [("Shhh / Peaceful", 1096)]),
        ],
    ),
    (
        "Stevie Wonder",
        (2021, 2026),
        [
            ("Songs in the Key of Life", 1976, [("Sir Duke", 234), ("As", 428), ("Isn't She Lovely", 394)]),
            ("Innervisions", 1973, [("Living for the City", 442), ("Higher Ground", 222)]),
        ],
    ),
    (
        "Erykah Badu",
        (2022, 2026),
        [
            ("Mama's Gun", 2000, [("Didn't Cha Know", 239), ("Bag Lady", 349), ("Cleva", 225)]),
            ("Baduizm", 1997, [("On & On", 226), ("Next Lifetime", 386)]),
        ],
    ),
    (
        "Sade",
        (2022, 2026),
        [
            ("Love Deluxe", 1992, [("No Ordinary Love", 440), ("Kiss of Life", 350), ("Cherish the Day", 334)]),
            ("Diamond Life", 1984, [("Smooth Operator", 298), ("Your Love Is King", 221)]),
        ],
    ),
    (
        "Marvin Gaye",
        (2021, 2024),
        [
            ("What's Going On", 1971, [("What's Going On", 233), ("Mercy Mercy Me", 196), ("Inner City Blues", 326)]),
        ],
    ),
    (
        "OutKast",
        (2021, 2023),
        [
            ("Aquemini", 1998, [("Aquemini", 319), ("Rosa Parks", 324), ("SpottieOttieDopaliscious", 426)]),
            ("Stankonia", 2000, [("Ms. Jackson", 270), ("B.O.B.", 304)]),
        ],
    ),
    (
        "Nina Simone",
        (2021, 2026),
        [
            ("Pastel Blues", 1965, [("Sinnerman", 622), ("Strange Fruit", 209)]),
            ("I Put a Spell on You", 1965, [("Feeling Good", 174), ("I Put a Spell on You", 155)]),
        ],
    ),
    (
        "Anderson .Paak",
        (2022, 2026),
        [
            ("Malibu", 2016, [("Come Down", 176), ("The Bird", 217), ("Am I Wrong", 253), ("Heart Don't Stand a Chance", 312)]),
        ],
    ),
    (
        "MF DOOM",
        (2021, 2023),
        [
            ("MM..FOOD", 2004, [("Rapp Snitch Knishes", 172), ("One Beer", 258), ("Hoe Cakes", 234)]),
            ("Madvillainy", 2004, [("Accordion", 118), ("All Caps", 130)]),
        ],
    ),
    (
        "Khruangbin",
        (2023, 2026),
        [
            ("Con Todo El Mundo", 2018, [("Maria Tambien", 191), ("August 10", 265), ("Friday Morning", 400)]),
            ("The Universe Smiles Upon You", 2015, [("White Gloves", 218), ("People Everywhere (Still Alive)", 159)]),
        ],
    ),
    (
        "Bill Withers",
        (2021, 2023),
        [
            ("Just As I Am", 1971, [("Ain't No Sunshine", 125), ("Grandma's Hands", 120)]),
            ("Still Bill", 1972, [("Use Me", 221), ("Lean on Me", 258)]),
        ],
    ),
    (
        "Flying Lotus",
        (2022, 2026),
        [
            ("Cosmogramma", 2010, [("Zodiac Shit", 164), ("MmmHmm", 254)]),
            ("You're Dead!", 2014, [("Never Catch Me", 234)]),
        ],
    ),
    (
        "D'Angelo",
        (2023, 2026),
        [
            ("Voodoo", 2000, [("Untitled (How Does It Feel)", 430), ("Send It On", 356), ("Spanish Joint", 344)]),
        ],
    ),
    (
        "A Tribe Called Quest",
        (2021, 2023),
        [
            ("The Low End Theory", 1991, [("Excursions", 233), ("Buggin' Out", 217), ("Check the Rhime", 216)]),
        ],
    ),
]

INTENTIONAL_PAIRS_2: List[Tuple[str, str]] = [
    ("Kendrick Lamar", "OutKast"),
    ("Kendrick Lamar", "Flying Lotus"),
    ("Kendrick Lamar", "Anderson .Paak"),
    ("Frank Ocean", "Sade"),
    ("Frank Ocean", "Erykah Badu"),
    ("Erykah Badu", "D'Angelo"),
    ("D'Angelo", "Stevie Wonder"),
    ("Stevie Wonder", "Marvin Gaye"),
    ("Marvin Gaye", "Bill Withers"),
    ("Miles Davis", "Nina Simone"),
    ("Miles Davis", "Flying Lotus"),
    ("MF DOOM", "A Tribe Called Quest"),
    ("Khruangbin", "Anderson .Paak"),
]


def _artwork_url(entity_type: str, name: str, artist: str = "") -> str:
    params = {"type": entity_type, "name": name}
    if artist:
        params["artist"] = artist
    return f"/api/artwork/image?{urlencode(params)}"


def _generate_synthetic_streams(
    seed: int = 202604,
    roster: List[Tuple[str, Tuple[int, int], List[Tuple[str, int, List[Tuple[str, int]]]]]] = CURATED_ROSTER,
    pairs: List[Tuple[str, str]] = INTENTIONAL_PAIRS,
    start_year: int = 2020,
) -> Tuple[List[Dict[str, Any]], Dict[str, int]]:
    rng = random.Random(seed)
    track_catalog: Dict[str, List[Dict[str, Any]]] = {}
    track_years: Dict[str, int] = {}

    for artist, _era, albums in roster:
        entries = []
        for album, year, tracks in albums:
            for idx, (track_name, dur_sec) in enumerate(tracks):
                tid = f"demo{abs(hash((artist, album, track_name))) % 10**14:014d}"
                entries.append(
                    {
                        "artist": artist,
                        "album": album,
                        "year": year,
                        "track": track_name,
                        "dur_ms": dur_sec * 1000,
                        "uri": f"spotify:track:{tid}",
                        "track_id": tid,
                    }
                )
                track_years[tid] = year
        track_catalog[artist] = entries

    pair_next: Dict[str, List[str]] = {}
    for a, b in pairs:
        pair_next.setdefault(a, []).append(b)
        pair_next.setdefault(b, []).append(a)

    platforms = ["osx", "ios", "windows", "web_player"]
    rows: List[Dict[str, Any]] = []
    start_dt = datetime(start_year, 1, 5, 9, 0, tzinfo=timezone.utc)
    end_dt = datetime(2026, 6, 30, 23, 0, tzinfo=timezone.utc)

    cur_day = start_dt
    while cur_day <= end_dt:
        year = cur_day.year
        # Build era-weighted artist pool for this year
        weighted_artists: List[str] = []
        for artist, (y0, y1), _albums in roster:
            if y0 <= year <= y1:
                # Peak in the middle/end of the artist's era window
                w = 6 if (year == y1 or year == (y0 + y1) // 2) else 4
            elif y1 <= 2023 and year > y1:
                # Let early-era artists go dormant so Habits -> Forgotten Favorites is richly populated
                w = 0
            else:
                w = 1
            weighted_artists.extend([artist] * w)

        # 1 to 2 sessions on ~84% of days (higher density on weekends/evenings)
        if rng.random() < (0.90 if cur_day.weekday() >= 4 else 0.80):
            sessions = 2 if rng.random() < 0.36 else 1
            for s_idx in range(sessions):
                hour = rng.choice([8, 9, 10, 13, 14, 16, 18, 19, 20, 21, 22, 23]) if s_idx == 0 else rng.choice([19, 20, 21, 22, 23])
                session_ts = cur_day.replace(hour=hour, minute=rng.randint(0, 50), second=rng.randint(0, 59))
                session_len = rng.randint(4, 11)
                current_artist = rng.choice(weighted_artists)
                platform = rng.choices(platforms, weights=[42, 34, 16, 8], k=1)[0]
                is_shuffle_session = rng.random() < 0.28

                for step in range(session_len):
                    # Decide whether to stay on artist (run of 1-3) or intentionally transition
                    if step > 0 and rng.random() < 0.58:
                        if not is_shuffle_session and current_artist in pair_next and rng.random() < 0.65:
                            current_artist = rng.choice(pair_next[current_artist])
                            reason_start = "clickrow"
                        else:
                            current_artist = rng.choice(weighted_artists)
                            reason_start = "trackdone" if is_shuffle_session else rng.choice(["clickrow", "playbtn", "trackdone"])
                    else:
                        reason_start = "clickrow" if step == 0 else "trackdone"

                    item = rng.choice(track_catalog[current_artist])
                    skipped = rng.random() < 0.13
                    if skipped:
                        ms_played = rng.randint(8_000, min(42_000, item["dur_ms"] // 3))
                        reason_end = "fwdbtn"
                    else:
                        ms_played = int(item["dur_ms"] * rng.uniform(0.82, 1.0))
                        reason_end = "trackdone"

                    rows.append(
                        {
                            "ts": session_ts.strftime("%Y-%m-%dT%H:%M:%SZ"),
                            "ms_played": ms_played,
                            "master_metadata_track_name": item["track"],
                            "master_metadata_album_artist_name": item["artist"],
                            "master_metadata_album_album_name": item["album"],
                            "spotify_track_uri": item["uri"],
                            "reason_start": reason_start,
                            "reason_end": reason_end,
                            "shuffle": is_shuffle_session,
                            "skipped": skipped,
                            "offline": rng.random() < 0.06,
                            "incognito_mode": False,
                            "conn_country": "US",
                            "platform": platform,
                        }
                    )
                    session_ts += timedelta(milliseconds=ms_played + rng.randint(1000, 9000))

        cur_day += timedelta(days=1)

    return rows, track_years


def _seed_track_years(track_years: Dict[str, int]) -> None:
    with db_mod.db_session() as conn:
        for tid, year in track_years.items():
            conn.execute(
                """
                INSERT OR REPLACE INTO rtcache.track_metadata (
                    track_id, release_date, release_year, source, enriched_at
                ) VALUES (?, ?, ?, 'demo_seed', '2026-07-01T00:00:00Z')
                """,
                (tid, f"{year}-01-01", year),
            )


def _build_demo_recommendations(
    overview: Dict[str, Any],
    rankings_artists: Dict[str, Any],
) -> Dict[str, Any]:
    top_artists = [a["name"] for a in rankings_artists.get("items", [])[:6]]
    broad_list = overview.get("broad_genres", [])[:6]
    total_broad = sum(g["plays"] for g in broad_list) or 1
    current_top_genres = [
        {"genre": g["genre"], "share": round(g["plays"] / total_broad, 4)}
        for g in broad_list
    ]
    now_iso = "2026-07-01T12:00:00Z"

    def make_item(
        entity_type: str,
        title: str,
        subtitle: str,
        album_name: str,
        genre: str,
        reason: str,
        shelf: str,
        novelty: str = "new",
    ) -> Dict[str, Any]:
        key = f"{entity_type}:{subtitle.lower()}:{title.lower()}" if entity_type != "artist" else f"artist:{title.lower()}"
        novelty_labels = {
            "new": "Fresh discovery",
            "deep_cut": "Deep cut",
            "vault": "From your vault",
        }
        return {
            "item_key": key,
            "entity_type": entity_type,
            "title": title,
            "subtitle": subtitle,
            "album_name": album_name or None,
            "image_url": _artwork_url(entity_type, title, "" if entity_type == "artist" else subtitle),
            "preview_url": None,
            "preview_track_name": title if entity_type == "track" else None,
            "spotify_url": f"https://open.spotify.com/search/{urlencode({'q': f'{title} {subtitle}'.strip()})[2:]}",
            "genre": genre,
            "reason": reason,
            "shelf": shelf,
            "novelty": novelty,
            "novelty_label": novelty_labels.get(novelty, "Fresh discovery"),
            "popularity": 68,
            "release_year": 2019,
            "duration_ms": 238000 if entity_type == "track" else None,
            "is_saved": False,
            "in_static_dataset": novelty == "vault",
            "entity_key": title.lower() if entity_type == "artist" else f"{subtitle.lower()}:::{title.lower()}",
        }

    vibe_items = [
        make_item("track", "Odessa", "Caribou", "Swim", "Electronic", "Warm analog synth texture echoing your Daft Punk & Boards of Canada rotation.", "vibe"),
        make_item("track", "Them Changes", "Thundercat", "Drunk", "R&B & Soul", "Connects your Flying Lotus & Anderson .Paak jazz-funk streak.", "vibe"),
        make_item("track", "Introvert", "Little Simz", "Sometimes I Might Be Introvert", "Hip-Hop & Rap", "Orchestral storytelling matching your Kendrick Lamar plays.", "vibe"),
        make_item("track", "Cherry-Coloured Funk", "Cocteau Twins", "Heaven or Las Vegas", "Indie & Alternative", "Dream-pop atmosphere echoing your Radiohead & Portishead nights.", "vibe"),
        make_item("track", "Nardis", "Bill Evans", "Explorations", "Jazz", "Late-night modal piano companion to Kind of Blue.", "vibe"),
        make_item("track", "Breathe", "Pink Floyd", "The Dark Side of the Moon", "Rock", "Spacious analog textures bridging Tame Impala and Radiohead.", "vibe"),
        make_item("track", "Subterranean Homesick Alien", "Radiohead", "OK Computer", "Indie & Alternative", "Atmospheric album deep cut from your #1 artist.", "vibe", "deep_cut"),
        make_item("track", "Veridis Quo", "Daft Punk", "Discovery", "Electronic", "Hypnotic nocturnal deep cut from your electronic core.", "vibe", "deep_cut"),
        make_item("track", "Blue in Green", "Miles Davis", "Kind of Blue", "Jazz", "Quiet late-night modal deep cut already in your library.", "vibe", "deep_cut"),
        make_item("artist", "Four Tet", "Electronic", "", "Electronic", "Organic modular percussion bridging Aphex Twin and Boards of Canada.", "vibe"),
        make_item("artist", "Thundercat", "R&B & Soul", "", "R&B & Soul", "Virtuosic bass & neo-soul overlapping Flying Lotus and Kendrick Lamar.", "vibe"),
        make_item("artist", "BadBadNotGood", "Jazz", "", "Jazz", "Modern jazz quartet collaborating across hip-hop and soul.", "vibe"),
        make_item("artist", "Beach House", "Indie & Alternative", "", "Indie & Alternative", "Hazy nocturnal organ textures aligned with your dream-pop listens.", "vibe"),
        make_item("artist", "Floating Points", "Electronic", "", "Electronic", "Widescreen jazz-inflected electronic arrangements.", "vibe"),
        make_item("artist", "Khruangbin", "Indie & Alternative", "", "Indie & Alternative", "Deep catalog psychedelic funk grooves.", "vibe", "deep_cut"),
        make_item("album", "Promises", "Floating Points", "Promises", "Electronic", "Meditative orchestral electronics with Pharoah Sanders.", "vibe"),
        make_item("album", "Sometimes I Might Be Introvert", "Little Simz", "Sometimes I Might Be Introvert", "Hip-Hop & Rap", "Widescreen narrative hip-hop with live soul orchestration.", "vibe"),
        make_item("album", "Bloom", "Beach House", "Bloom", "Indie & Alternative", "Cohesive late-night album arc built for front-to-back listening.", "vibe"),
        make_item("album", "In a Silent Way", "Miles Davis", "In a Silent Way", "Jazz", "Electric jazz-fusion deep cut from your Miles Davis catalog.", "vibe", "deep_cut"),
    ]

    wildcard_items = [
        make_item("track", "Clube da Esquina No. 2", "Milton Nascimento", "Clube da Esquina", "Latin & World", "Lush 1970s Brazilian MPB harmonies far outside your usual rotation.", "wildcard"),
        make_item("track", "Chan Chan", "Buena Vista Social Club", "Buena Vista Social Club", "Latin & World", "Warm acoustic Cuban son recorded live in Havana.", "wildcard"),
        make_item("track", "Zombie", "Fela Kuti", "Zombie", "Latin & World", "Hypnotic Afrobeat horn grooves and polyrhythms.", "wildcard"),
        make_item("artist", "Fela Kuti", "Latin & World", "", "Latin & World", "Pioneer of Nigerian Afrobeat polyrhythms.", "wildcard"),
        make_item("artist", "Buena Vista Social Club", "Latin & World", "", "Latin & World", "Timeless Cuban ensemble acoustics.", "wildcard"),
        make_item("album", "Clube da Esquina", "Milton Nascimento", "Clube da Esquina", "Latin & World", "Landmark 1972 Brazilian psychedelic folk-jazz double album.", "wildcard"),
        make_item("track", "Gnossienne No. 1", "Erik Satie", "Gymnopedies & Gnossiennes", "Classical & Instrumental", "Minimalist solo piano for quiet late-night resets.", "wildcard"),
        make_item("track", "Says", "Nils Frahm", "Spaces", "Classical & Instrumental", "Slow-building arpeggiated synth and felt piano meditation.", "wildcard"),
        make_item("artist", "Nils Frahm", "Classical & Instrumental", "", "Classical & Instrumental", "Intimate felt piano & analog tape ambience.", "wildcard"),
        make_item("artist", "Max Richter", "Classical & Instrumental", "", "Classical & Instrumental", "Modern classical strings with ambient minimalism.", "wildcard"),
        make_item("album", "Spaces", "Nils Frahm", "Spaces", "Classical & Instrumental", "Live piano and synth recordings spanning two years.", "wildcard"),
        make_item("track", "The Thrill Is Gone", "B.B. King", "Completely Well", "Blues & Reggae", "Expressive electric blues phrasing with string arrangements.", "wildcard"),
        make_item("track", "Concrete Jungle", "Bob Marley & The Wailers", "Catch a Fire", "Blues & Reggae", "Deep roots reggae basslines and soulful guitar.", "wildcard"),
        make_item("artist", "Augustus Pablo", "Blues & Reggae", "", "Blues & Reggae", "Pioneering Jamaican dub and melodica soundscapes.", "wildcard"),
        make_item("album", "King Tubbys Meets Rockers Uptown", "Augustus Pablo", "King Tubbys Meets Rockers Uptown", "Blues & Reggae", "Foundational 1976 dub reggae masterpiece.", "wildcard"),
        make_item("track", "Pink Moon", "Nick Drake", "Pink Moon", "Folk & Country", "Sparse acoustic guitar and hushed late-night songwriting.", "wildcard"),
        make_item("track", "Jolene", "Dolly Parton", "Jolene", "Folk & Country", "Driving fingerpicked country storytelling classic.", "wildcard"),
        make_item("artist", "Townes Van Zandt", "Folk & Country", "", "Folk & Country", "Poetic Texas folk troubadour with timeless melodies.", "wildcard"),
        make_item("album", "Pink Moon", "Nick Drake", "Pink Moon", "Folk & Country", "Intimate 28-minute solo acoustic benchmark.", "wildcard"),
    ]

    throwback_items = [
        make_item("track", "Marquee Moon", "Television", "Marquee Moon", "Punk & Post-Punk", "Twin-guitar post-punk classic echoing your Talking Heads era.", "throwback", "new"),
        make_item("track", "Disorder", "Joy Division", "Unknown Pleasures", "Punk & Post-Punk", "Driving Manchester post-punk basslines from your 2020–2022 taste arc.", "throwback", "new"),
        make_item("track", "Once in a Lifetime", "Talking Heads", "Remain in Light", "Punk & Post-Punk", "From your 2020–2023 art-punk vault.", "throwback", "vault"),
        make_item("artist", "Television", "Punk & Post-Punk", "", "Punk & Post-Punk", "1970s New York post-punk discovery matching Talking Heads.", "throwback", "new"),
        make_item("album", "Marquee Moon", "Television", "Marquee Moon", "Punk & Post-Punk", "Essential 1977 post-punk guitar interplay.", "throwback", "new"),
        make_item("track", "Kyoto", "Phoebe Bridgers", "Punisher", "Folk & Country", "Top autumn track from your 2021 listening era.", "throwback", "vault"),
        make_item("track", "Skinny Love", "Bon Iver", "For Emma, Forever Ago", "Folk & Country", "Defining acoustic staple from your 2020–2022 winter rotation.", "throwback", "vault"),
        make_item("track", "Angeles", "Elliott Smith", "Either/Or", "Folk & Country", "Intimate acoustic discovery paired with your Bon Iver & Phoebe Bridgers era.", "throwback", "new"),
        make_item("artist", "Elliott Smith", "Folk & Country", "", "Folk & Country", "Whispered indie-folk songwriting in the lineage of Punisher.", "throwback", "new"),
        make_item("album", "Either/Or", "Elliott Smith", "Either/Or", "Folk & Country", "1997 acoustic indie-folk cornerstone.", "throwback", "new"),
        make_item("track", "Someday", "The Strokes", "Is This It", "Rock", "Heavy rotation during your 2020 indie rock peak.", "throwback", "vault"),
        make_item("track", "Dreams", "Fleetwood Mac", "Rumours", "Rock", "Classic rock staple from your 2020–2023 archive.", "throwback", "vault"),
        make_item("track", "1979", "The Smashing Pumpkins", "Mellon Collie", "Rock", "Nostalgic 90s alt-rock discovery aligned with your early export years.", "throwback", "new"),
        make_item("artist", "The Strokes", "Rock", "", "Rock", "Core band from your 2020–2022 rock phase.", "throwback", "vault"),
        make_item("album", "Is This It", "The Strokes", "Is This It", "Rock", "Revisit a defining 2020 garage-rock era album.", "throwback", "vault"),
        make_item("track", "Glory Box", "Portishead", "Dummy", "Electronic", "From your 2020–2021 late-night trip-hop vault.", "throwback", "vault"),
        make_item("track", "Unfinished Sympathy", "Massive Attack", "Blue Lines", "Electronic", "Fresh discovery paired with your dormant Bristol sound phase.", "throwback", "new"),
        make_item("artist", "Portishead", "Electronic", "", "Electronic", "Core artist from your 2020–2022 era.", "throwback", "vault"),
        make_item("album", "Dummy", "Portishead", "Dummy", "Electronic", "Revisit a defining 2020–2021 album.", "throwback", "vault"),
    ]

    def build_rec_payload(source_label: str) -> Dict[str, Any]:
        is_live = source_label == "live"
        ordered_vibe = (vibe_items[3:] + vibe_items[:3]) if is_live else vibe_items
        ordered_wildcard = (wildcard_items[6:] + wildcard_items[:6]) if is_live else wildcard_items
        ordered_throwback = (throwback_items[10:] + throwback_items[:10]) if is_live else throwback_items
        return {
            "effective_source": source_label,
            "connected": True,
            "engine": "Demo Catalog + Ephemeral Previews",
            "fetched_at": now_iso,
            "from_cache": True,
            "seed_offset": 0,
            "allow_known_deep_cuts": False,
            "saved_count": 0,
            "dismissed_count": 0,
            "current_top_genres": current_top_genres,
            "available_wildcard_genres": ["Latin & World", "Classical & Instrumental", "Blues & Reggae", "Folk & Country"],
            "available_throwback_genres": ["Punk & Post-Punk", "Folk & Country", "Rock", "Electronic"],
            "shelves": {
                "vibe": {
                    "id": "vibe",
                    "title": "On Your Vibe",
                    "subtitle": (
                        "Tuned to your Live Spotify 4-week Jazz, Soul & Electronic pulse"
                        if is_live
                        else "Tailored to your all-time Static Export Indie, Electronic & Hip-Hop core"
                    ),
                    "seed_artists": (top_artists[2:] + top_artists[:2]) if is_live else top_artists,
                    "items": ordered_vibe,
                },
                "wildcard": {
                    "id": "wildcard",
                    "title": "Outside Your Vibe",
                    "subtitle": (
                        "Modern classical & ambient piano wildcards contrasting your recent pulse"
                        if is_live
                        else "Contrasting Latin, Afrobeat & global acoustics far outside your export"
                    ),
                    "active_genre": "Classical & Instrumental" if is_live else "Latin & World",
                    "items": ordered_wildcard,
                },
                "throwback": {
                    "id": "throwback",
                    "title": "Past Genre Throwback",
                    "subtitle": (
                        "Rediscoveries from your dormant 2020–2022 Rock & Indie era"
                        if is_live
                        else "Rediscoveries from your dormant 2020–2022 Post-Punk & Trip-Hop era"
                    ),
                    "active_genre": "Rock" if is_live else "Punk & Post-Punk",
                    "peak_year": 2020 if is_live else 2021,
                    "past_plays": 580 if is_live else 640,
                    "items": ordered_throwback,
                },
            },
            "warnings": [],
        }

    return {
        "export": build_rec_payload("export"),
        "live": build_rec_payload("live"),
    }


LIVE_WINDOW_LABELS: List[Tuple[str, str]] = [
    ("long_term", "Last 12 Months"),
    ("medium_term", "Last 6 Months"),
    ("short_term", "Last 4 Weeks"),
]


def _rank_popularity(idx: int) -> int:
    """Deterministic popularity spread across Underground / Niche / Indie / Popular / Mainstream."""
    spread = [84, 78, 72, 66, 58, 52, 46, 39, 33, 62, 74, 82, 49, 37, 68, 55, 29, 76, 61, 43, 86, 54, 35, 64, 48, 71]
    return spread[(idx - 1) % len(spread)]


def _window_order(items: List[Dict[str, Any]], window: str) -> List[Dict[str, Any]]:
    if not items:
        return []
    if window == "long_term":
        return list(items)
    if window == "medium_term":
        return list(items[3:]) + list(items[:3])
    n = len(items)
    picks: List[Dict[str, Any]] = []
    used = set()
    promo_indices = [7, 11, 2, 14, 0, 9, 17, 4, 12, 1, 15, 6, 19, 3, 8, 5]
    for idx in promo_indices:
        if 0 <= idx < n and idx not in used:
            picks.append(items[idx])
            used.add(idx)
    for idx in range(n):
        if idx not in used and len(picks) < min(20, n):
            picks.append(items[idx])
            used.add(idx)
    return picks


def _build_demo_live_overviews(
    overview_12m: Dict[str, Any],
    rankings_artists_12m: Dict[str, Any],
    rankings_tracks_12m: Dict[str, Any],
    rankings_albums_12m: Dict[str, Any],
    recently_played: List[Dict[str, Any]],
    archived_plays_total: int,
    track_durations_sec: Dict[str, int],
    account: Dict[str, Any],
    now_iso: str,
) -> Dict[str, Any]:
    roster_dur_ms = {k: v * 1000 for k, v in track_durations_sec.items()}
    all_artists_12m = rankings_artists_12m.get("items", [])
    all_tracks_12m = rankings_tracks_12m.get("items", [])
    all_albums_12m = rankings_albums_12m.get("items", [])

    long_term_artist_rank = {it["key"]: idx for idx, it in enumerate(all_artists_12m, start=1)}
    short_term_artist_items = _window_order(all_artists_12m, "short_term")
    short_term_artist_rank = {it["key"]: idx for idx, it in enumerate(short_term_artist_items, start=1)}

    def make_live_artists(items: List[Dict[str, Any]], window: str) -> List[Dict[str, Any]]:
        ordered = _window_order(items, window)
        out = []
        for idx, it in enumerate(ordered[:30], start=1):
            lt_rank = long_term_artist_rank.get(it["key"])
            st_rank = short_term_artist_rank.get(it["key"])
            if window == "long_term":
                cmp_rank = st_rank
                delta = (idx - st_rank) if st_rank is not None else None
                trend = "up" if (delta is not None and delta >= 3) else ("down" if (delta is not None and delta <= -3) else "steady")
                cmp_label = f"4w #{st_rank}" if st_rank is not None else "Not in 4w top"
            else:
                cmp_rank = lt_rank
                delta = (lt_rank - idx) if lt_rank is not None else None
                if delta is None:
                    trend = "new"
                elif delta >= 3:
                    trend = "up"
                elif delta <= -3:
                    trend = "down"
                else:
                    trend = "steady"
                cmp_label = f"12m #{lt_rank}" if lt_rank is not None else "New in window"

            out.append(
                {
                    "rank": idx,
                    "id": f"demo_a_{it['key']}",
                    "name": it["name"],
                    "subtitle": it.get("primary_genre") or "Indie & Alternative",
                    "image_url": _artwork_url("artist", it["name"]),
                    "primary_genre": it.get("primary_genre") or "Indie & Alternative",
                    "broad_genres": [it.get("primary_genre") or "Indie & Alternative"],
                    "raw_genres": it.get("raw_genres") or [],
                    "popularity": _rank_popularity(idx),
                    "followers": 1_800_000 - idx * 45_000,
                    "spotify_url": None,
                    "entity_key": it["key"],
                    "in_static_dataset": True,
                    "static_plays": it["plays"],
                    "trend": trend,
                    "rank_delta": delta,
                    "compare_rank": cmp_rank,
                    "compare_label": cmp_label,
                }
            )
        return out

    def make_live_tracks(items: List[Dict[str, Any]], window: str) -> List[Dict[str, Any]]:
        ordered = _window_order(items, window)
        out = []
        trends = ["up", "steady", "new", "steady", "down"]
        for idx, it in enumerate(ordered[:30], start=1):
            dur_ms = roster_dur_ms.get(it["key"], 195000 + (idx % 7) * 32000)
            out.append(
                {
                    "rank": idx,
                    "id": f"demo_t_{idx}_{window}",
                    "name": it["name"],
                    "subtitle": it["subtitle"],
                    "album_name": it.get("album_name") or "",
                    "image_url": _artwork_url("track", it["name"], it["subtitle"]),
                    "primary_genre": it.get("primary_genre") or "Indie & Alternative",
                    "raw_genres": it.get("raw_genres") or [],
                    "popularity": _rank_popularity(idx + 2),
                    "duration_ms": dur_ms,
                    "release_year": it.get("release_year") or 2015,
                    "spotify_url": None,
                    "entity_key": it["key"],
                    "in_static_dataset": True,
                    "static_plays": it["plays"],
                    "trend": trends[idx % len(trends)],
                    "rank_delta": (3 if idx % 3 == 0 else (-2 if idx % 5 == 0 else 0)),
                    "compare_rank": idx + 1,
                    "compare_label": "vs 12 months",
                }
            )
        return out

    def make_live_albums(items: List[Dict[str, Any]], window: str) -> List[Dict[str, Any]]:
        ordered = _window_order(items, window)
        out = []
        for idx, it in enumerate(ordered[:20], start=1):
            out.append(
                {
                    "rank": idx,
                    "id": f"demo_al_{idx}_{window}",
                    "name": it["name"],
                    "subtitle": it["subtitle"],
                    "image_url": _artwork_url("album", it["name"], it["subtitle"]),
                    "primary_genre": it.get("primary_genre") or "Indie & Alternative",
                    "release_year": it.get("release_year") or 2015,
                    "track_count": it.get("unique_tracks") or 3,
                    "best_track_rank": idx,
                    "score": round(float(it.get("hours") or 5.0) * 10, 1),
                    "popularity": _rank_popularity(idx + 1),
                    "spotify_url": None,
                    "entity_key": it["key"],
                    "in_static_dataset": True,
                    "static_plays": it["plays"],
                }
            )
        return out

    def compute_window_broad_genres(artists: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
        weights: Dict[str, float] = {}
        counts: Dict[str, int] = {}
        n = max(len(artists), 1)
        for idx, a in enumerate(artists, start=1):
            g = a.get("primary_genre") or "Unclassified"
            if g == "Unclassified":
                continue
            w = float(n - idx + 1)
            weights[g] = weights.get(g, 0.0) + w
            counts[g] = counts.get(g, 0) + 1
        total_w = sum(weights.values()) or 1.0
        return [
            {
                "genre": g,
                "score": round(w, 1),
                "share": round((w / total_w) * 100.0, 1),
                "artists": counts[g],
            }
            for g, w in sorted(weights.items(), key=lambda kv: -kv[1])[:12]
        ]

    def compute_decades(tracks: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
        dec_counts: Dict[str, int] = {}
        for t in tracks:
            yr = t.get("release_year")
            if isinstance(yr, int) and 1950 <= yr <= 2030:
                dec = f"{(yr // 10) * 10}s"
                dec_counts[dec] = dec_counts.get(dec, 0) + 1
        return [{"decade": dec, "tracks": cnt} for dec, cnt in sorted(dec_counts.items())]

    def compute_popularity_buckets(
        tracks: List[Dict[str, Any]], artists: List[Dict[str, Any]]
    ) -> List[Dict[str, Any]]:
        buckets = [
            ("0–20 Underground", 0, 20),
            ("21–40 Niche", 21, 40),
            ("41–60 Indie", 41, 60),
            ("61–80 Popular", 61, 80),
            ("81–100 Mainstream", 81, 100),
        ]
        out = []
        for label, lo, hi in buckets:
            t_cnt = sum(1 for t in tracks if isinstance(t.get("popularity"), (int, float)) and lo <= t["popularity"] <= hi)
            a_cnt = sum(1 for a in artists if isinstance(a.get("popularity"), (int, float)) and lo <= a["popularity"] <= hi)
            out.append({"bucket": label, "tracks": t_cnt, "artists": a_cnt})
        return out

    overviews_by_range: Dict[str, Any] = {}
    range_meta = [
        ("short_term", "Last 4 Weeks"),
        ("medium_term", "Last 6 Months"),
        ("long_term", "Last ~12 Months"),
    ]
    for r_key, r_label in range_meta:
        live_artists = make_live_artists(all_artists_12m, r_key)
        live_tracks = make_live_tracks(all_tracks_12m, r_key)
        live_albums = make_live_albums(all_albums_12m, r_key)
        win_broad = compute_window_broad_genres(live_artists)
        win_decades = compute_decades(live_tracks)
        win_pop_buckets = compute_popularity_buckets(live_tracks, live_artists)
        rel_years = sorted(int(t["release_year"]) for t in live_tracks if isinstance(t.get("release_year"), int))
        med_yr = rel_years[len(rel_years) // 2] if rel_years else 2012
        avg_yr = round(sum(rel_years) / len(rel_years)) if rel_years else 2008
        overviews_by_range[r_key] = {
            "connected": True,
            "time_range": r_key,
            "time_range_label": r_label,
            "fetched_at": now_iso,
            "from_cache": True,
            "warnings": [],
            "account": account,
            "kpis": {
                "top_artists_count": len(live_artists),
                "top_tracks_count": len(live_tracks),
                "top_albums_count": len(live_albums),
                "top_genre": win_broad[0]["genre"] if win_broad else "Indie & Alternative",
                "top_genre_share": win_broad[0]["share"] if win_broad else 25.0,
                "tagged_artists_count": len(live_artists),
                "avg_popularity": round(sum(a["popularity"] for a in live_artists) / max(len(live_artists), 1), 1),
                "uniqueness_score": overview_12m.get("kpis", {}).get("uniqueness_score") or 64,
                "uniqueness_label": overview_12m.get("kpis", {}).get("uniqueness_label") or "Crate Digger",
                "obscurity_score": overview_12m.get("kpis", {}).get("obscurity_score") or 58,
                "genre_diversity_score": overview_12m.get("kpis", {}).get("genre_diversity_score") or 79,
                "popularity_source": "open_catalog",
                "new_discoveries_count": 6 if r_key == "short_term" else (8 if r_key == "medium_term" else 11),
                "median_release_year": med_yr,
                "avg_release_year": avg_yr,
                "decades_count": len(win_decades),
                "recent_plays_archived": archived_plays_total,
            },
            "uniqueness": overview_12m.get("uniqueness"),
            "broad_genres": win_broad,
            "decades": win_decades,
            "popularity_buckets": win_pop_buckets,
            "top_artists": live_artists,
            "top_tracks": live_tracks,
            "top_albums": live_albums,
            "recently_played": recently_played,
        }
    return overviews_by_range


def _build_demo_live_genres(
    overviews_by_range: Dict[str, Any],
    account: Dict[str, Any],
    now_iso: str,
) -> Dict[str, Dict[str, Any]]:
    def build_variant(level: str, value_mode: str, top_n: int) -> Dict[str, Any]:
        period_scores: Dict[str, Dict[str, float]] = {}
        period_totals: Dict[str, float] = {}
        total_slots = 0
        classified_slots = 0
        genre_total: Dict[str, float] = {}
        genre_artists: Dict[str, set] = {}

        for tr, period_label in LIVE_WINDOW_LABELS:
            artists = overviews_by_range[tr]["top_artists"]
            n_items = max(len(artists), 1)
            p_scores: Dict[str, float] = {}
            p_tot = 0.0
            for idx, a in enumerate(artists, start=1):
                w = float(n_items - idx + 1)
                total_slots += 1
                primary = a.get("primary_genre") or "Unclassified"
                raws = a.get("raw_genres") or []
                is_cls = primary != "Unclassified"
                if is_cls:
                    classified_slots += 1
                if level == "broad":
                    if not is_cls:
                        continue
                    p_scores[primary] = p_scores.get(primary, 0.0) + w
                    genre_total[primary] = genre_total.get(primary, 0.0) + w
                    genre_artists.setdefault(primary, set()).add(a["entity_key"])
                    p_tot += w
                else:
                    tags = raws[:4] if raws else ([primary] if is_cls else [])
                    if not tags:
                        continue
                    split_w = w / len(tags)
                    for tag in tags:
                        p_scores[tag] = p_scores.get(tag, 0.0) + split_w
                        genre_total[tag] = genre_total.get(tag, 0.0) + split_w
                        genre_artists.setdefault(tag, set()).add(a["entity_key"])
                    p_tot += w
            period_scores[period_label] = p_scores
            period_totals[period_label] = p_tot

        sorted_g = sorted(genre_total.items(), key=lambda kv: -kv[1])
        top_g = [g for g, _ in sorted_g[:top_n]]
        has_other = len(sorted_g) > top_n
        series_list = list(top_g) + (["Other"] if has_other else [])

        timeline_rows: List[Dict[str, Any]] = []
        period_shares: Dict[str, Dict[str, float]] = {}
        for _, period_label in LIVE_WINDOW_LABELS:
            p_map = period_scores.get(period_label, {})
            p_tot = period_totals.get(period_label, 0.0)
            row: Dict[str, Any] = {"period": period_label}
            other_val = sum(v for k, v in p_map.items() if k not in top_g)
            for g in top_g:
                raw_v = p_map.get(g, 0.0)
                pct = round((raw_v / p_tot) * 100.0, 1) if p_tot > 0 else 0.0
                period_shares.setdefault(g, {})[period_label] = pct
                row[g] = pct if value_mode == "share" else round(raw_v, 1)
            if has_other:
                o_pct = round((other_val / p_tot) * 100.0, 1) if p_tot > 0 else 0.0
                period_shares.setdefault("Other", {})[period_label] = o_pct
                row["Other"] = o_pct if value_mode == "share" else round(other_val, 1)
            timeline_rows.append(row)

        grand_total = sum(genre_total.values()) or 1.0
        summary_rows = []
        for g in series_list:
            val = (
                sum(v for k, v in genre_total.items() if k not in top_g)
                if g == "Other"
                else genre_total.get(g, 0.0)
            )
            s12 = period_shares.get(g, {}).get("Last 12 Months", 0.0)
            s6 = period_shares.get(g, {}).get("Last 6 Months", 0.0)
            s4 = period_shares.get(g, {}).get("Last 4 Weeks", 0.0)
            summary_rows.append(
                {
                    "genre": g,
                    "value": round(val, 1),
                    "share": round((val / grand_total) * 100.0, 1),
                    "share_12m": s12,
                    "share_6m": s6,
                    "share_4w": s4,
                    "delta_4w_vs_12m": round(s4 - s12, 1),
                    "artists": len(genre_artists.get(g, set())),
                }
            )

        rising_g = sorted(
            [s for s in summary_rows if s["genre"] not in ("Other", "Unclassified")],
            key=lambda s: (-s["delta_4w_vs_12m"], -s["share_4w"]),
        )
        moment_genre = rising_g[0] if rising_g else None

        return {
            "connected": True,
            "fetched_at": now_iso,
            "from_cache": True,
            "account": {
                "spotify_user_id": account["spotify_user_id"],
                "display_name": account["display_name"],
            },
            "level": level,
            "parent_genre": None,
            "value_mode": value_mode,
            "series": series_list,
            "timeline": timeline_rows,
            "summary": summary_rows,
            "genre_of_the_moment": moment_genre,
            "coverage": {
                "classified_slots": classified_slots,
                "total_slots": total_slots,
                "ratio": round(classified_slots / total_slots, 3) if total_slots > 0 else 0.0,
            },
            "warnings": [],
        }

    return {
        "broad:share": build_variant("broad", "share", top_n=12),
        "broad:score": build_variant("broad", "score", top_n=12),
        "subgenre:share": build_variant("subgenre", "share", top_n=80),
        "subgenre:score": build_variant("subgenre", "score", top_n=80),
    }


def _build_demo_live_habits(
    overviews_by_range: Dict[str, Any],
    habits_12m: Dict[str, Any],
    archived_plays_total: int,
    account: Dict[str, Any],
    now_iso: str,
) -> Dict[str, Any]:
    short_term_artists = overviews_by_range["short_term"]["top_artists"]
    long_term_artists = overviews_by_range["long_term"]["top_artists"]
    long_term_by_key = {a["entity_key"]: a for a in long_term_artists}
    short_term_keys = {a["entity_key"] for a in short_term_artists}

    rising_obsessions: List[Dict[str, Any]] = []
    for idx, a in enumerate(short_term_artists, start=1):
        lt_entry = long_term_by_key.get(a["entity_key"])
        lt_rank = lt_entry["rank"] if lt_entry else None
        if lt_rank is None:
            rising_obsessions.append(
                {
                    "name": a["name"],
                    "rank_4w": idx,
                    "rank_12m": None,
                    "delta": None,
                    "status": "NEW",
                    "primary_genre": a["primary_genre"],
                    "image_url": a["image_url"],
                    "entity_key": a["entity_key"],
                    "in_static_dataset": True,
                }
            )
        elif lt_rank - idx >= 2:
            delta = lt_rank - idx
            rising_obsessions.append(
                {
                    "name": a["name"],
                    "rank_4w": idx,
                    "rank_12m": lt_rank,
                    "delta": delta,
                    "status": f"+{delta}",
                    "primary_genre": a["primary_genre"],
                    "image_url": a["image_url"],
                    "entity_key": a["entity_key"],
                    "in_static_dataset": True,
                }
            )
    rising_obsessions = rising_obsessions[:10]

    cooling_staples: List[Dict[str, Any]] = [
        {
            "name": a["name"],
            "rank_12m": a["rank"],
            "primary_genre": a["primary_genre"],
            "image_url": a["image_url"],
            "entity_key": a["entity_key"],
            "in_static_dataset": True,
            "static_plays": int(a.get("static_plays") or 0),
        }
        for a in long_term_artists
        if a["entity_key"] not in short_term_keys
    ][:10]

    long_term_tracks = overviews_by_range["long_term"]["top_tracks"]
    durations_sec = [
        float(t["duration_ms"]) / 1000.0
        for t in long_term_tracks
        if isinstance(t.get("duration_ms"), (int, float)) and t["duration_ms"] > 0
    ]
    sorted_dur = sorted(durations_sec)
    dur_buckets = [
        ("<2:30", 0, 150),
        ("2:30–3:30", 150, 210),
        ("3:30–4:30", 210, 270),
        ("4:30–6:00", 270, 360),
        ("6:00+", 360, 100000),
    ]
    duration_distribution = [
        {"bucket": lbl, "tracks": sum(1 for d in durations_sec if lo <= d < hi)}
        for lbl, lo, hi in dur_buckets
    ]
    avg_track_sec = round(sum(durations_sec) / len(durations_sec)) if durations_sec else 245
    median_track_sec = round(sorted_dur[len(sorted_dur) // 2]) if sorted_dur else 238

    saved_dates = [
        "2026-06-28T21:14:00Z",
        "2026-06-24T19:42:00Z",
        "2026-06-18T22:05:00Z",
        "2026-06-11T17:30:00Z",
        "2026-05-29T20:15:00Z",
        "2026-05-19T14:22:00Z",
        "2026-05-07T23:01:00Z",
        "2026-04-25T18:45:00Z",
        "2026-04-12T21:10:00Z",
        "2026-03-30T16:50:00Z",
        "2026-03-14T20:33:00Z",
        "2026-02-22T19:08:00Z",
    ]
    recent_saved_tracks = [
        {
            "added_at": saved_dates[idx % len(saved_dates)],
            "track_name": t["name"],
            "artist_name": t["subtitle"],
            "album_name": t.get("album_name") or "",
            "image_url": t["image_url"],
            "spotify_url": f"https://open.spotify.com/search/{urlencode({'q': (t['name'] + ' ' + t['subtitle']).strip()})[2:]}",
        }
        for idx, t in enumerate(overviews_by_range["short_term"]["top_tracks"][:12])
    ]

    window_turnover = [
        {
            "window": "Last 12 Months",
            "total": 26,
            "new_since_export": 4,
            "returning_from_export": 22,
            "new_vs_12m": 0,
            "core_12m": 26,
        },
        {
            "window": "Last 6 Months",
            "total": 24,
            "new_since_export": 6,
            "returning_from_export": 18,
            "new_vs_12m": 5,
            "core_12m": 19,
        },
        {
            "window": "Last 4 Weeks",
            "total": 20,
            "new_since_export": 7,
            "returning_from_export": 13,
            "new_vs_12m": 8,
            "core_12m": 12,
        },
    ]

    return {
        "connected": True,
        "fetched_at": now_iso,
        "from_cache": True,
        "account": {
            "spotify_user_id": account["spotify_user_id"],
            "display_name": account["display_name"],
        },
        "recent_plays_archived": archived_plays_total,
        "heatmap": habits_12m.get("heatmap", []),
        "sessions": habits_12m.get(
            "sessions",
            {
                "total_sessions": 0,
                "avg_minutes": 0.0,
                "longest_minutes": 0.0,
                "histogram": [],
            },
        ),
        "binge_days": habits_12m.get("binge_days", [])[:7],
        "window_turnover": window_turnover,
        "rising_obsessions": rising_obsessions,
        "cooling_staples": cooling_staples,
        "track_length": {
            "avg_seconds": avg_track_sec,
            "median_seconds": median_track_sec,
            "explicit_pct": 23,
            "distribution": duration_distribution,
        },
        "saved_library": {
            "total_fetched": 50,
            "by_month": [
                {"month": "2026-01", "saved": 6},
                {"month": "2026-02", "saved": 8},
                {"month": "2026-03", "saved": 11},
                {"month": "2026-04", "saved": 9},
                {"month": "2026-05", "saved": 7},
                {"month": "2026-06", "saved": 9},
            ],
            "recent_tracks": recent_saved_tracks,
        },
        "warnings": [],
    }


def _build_demo_live_views(
    overview_12m: Dict[str, Any],
    rankings_artists_12m: Dict[str, Any],
    rankings_tracks_12m: Dict[str, Any],
    rankings_albums_12m: Dict[str, Any],
    live_graphs_raw: Dict[str, Dict[str, Any]],
    habits_12m: Dict[str, Any],
    home_export: Dict[str, Any],
    track_durations_sec: Dict[str, int],
) -> Dict[str, Any]:
    now_iso = "2026-07-01T12:00:00Z"
    account = {
        "spotify_user_id": "demo_listener",
        "display_name": "Demo Listener",
        "avatar_url": None,
    }
    recently_played = [
        {
            "played_at": p["played_at"],
            "played_at_epoch": 1782800000 - idx * 900,
            "track_id": f"demo_rp_{idx}",
            "track_name": p["track_name"],
            "artist_name": p["artist_name"],
            "album_name": p.get("album_name"),
            "album_image_url": _artwork_url("track", p["track_name"], p["artist_name"]),
            "duration_ms": p.get("ms_played") or 230000,
            "popularity": 72,
            "track_url": None,
            "artist_key": p.get("artist_key"),
        }
        for idx, p in enumerate(home_export.get("recent_plays", [])[:30])
    ]
    archived_plays_total = sum(int(c.get("plays", 0)) for c in habits_12m.get("heatmap", [])) or len(recently_played)

    overviews_by_range = _build_demo_live_overviews(
        overview_12m,
        rankings_artists_12m,
        rankings_tracks_12m,
        rankings_albums_12m,
        recently_played,
        archived_plays_total,
        track_durations_sec,
        account,
        now_iso,
    )
    live_genres_by_key = _build_demo_live_genres(overviews_by_range, account, now_iso)
    live_graphs = {
        key: {
            **g,
            "connected": True,
            "fetched_at": now_iso,
            "from_cache": True,
            "recent_plays_count": len(recently_played),
            "warnings": [],
        }
        for key, g in live_graphs_raw.items()
    }
    live_habits = _build_demo_live_habits(
        overviews_by_range, habits_12m, archived_plays_total, account, now_iso
    )

    return {
        "overview": overviews_by_range,
        "genres": live_genres_by_key["broad:share"],
        "genres_by_key": live_genres_by_key,
        "graph": live_graphs["artist:genre"],
        "graphs": live_graphs,
        "habits": live_habits,
    }


def _rewrite_artwork_urls(obj: Any) -> Any:
    """Guarantee zero proprietary CDN URLs remain in the generated demo snapshot."""
    if isinstance(obj, dict):
        return {k: _rewrite_artwork_urls(v) for k, v in obj.items()}
    if isinstance(obj, list):
        return [_rewrite_artwork_urls(v) for v in obj]
    if isinstance(obj, str) and (
        "dzcdn.net" in obj or "scdn.co" in obj or "deezer.com" in obj
    ):
        return None
    return obj


def generate_snapshot(
    output_path: Path = OUTPUT_PATH,
    *,
    dataset_id: int = 1,
    dataset_name: str = DATASET_1_NAME,
    roster: List[Tuple[str, Tuple[int, int], List[Tuple[str, int, List[Tuple[str, int]]]]]] = CURATED_ROSTER,
    pairs: List[Tuple[str, str]] = INTENTIONAL_PAIRS,
    seed: int = 202604,
    start_year: int = 2020,
    extra_datasets: Optional[List[Dict[str, Any]]] = None,
    dataset_snapshots: Optional[Dict[str, str]] = None,
) -> Path:
    rows, track_years = _generate_synthetic_streams(
        seed=seed, roster=roster, pairs=pairs, start_year=start_year
    )
    raw_bytes = json.dumps(rows).encode("utf-8")

    with tempfile.TemporaryDirectory(prefix="soundweave_demo_gen_") as tmp_dir:
        tmp_path = Path(tmp_dir)
        # Redirect DB paths to temporary Personal Store & Runtime Cache while reading committed Open Catalog seed
        config_mod.DATA_DIR = tmp_path
        config_mod.PERSONAL_DB_PATH = tmp_path / "personal.db"
        config_mod.DB_PATH = config_mod.PERSONAL_DB_PATH
        config_mod.RUNTIME_CACHE_DB_PATH = tmp_path / "runtime_cache.db"
        config_mod.OPEN_CATALOG_DB_PATH = tmp_path / "open_catalog.db"
        config_mod.LEGACY_DB_PATH = tmp_path / "_no_legacy.db"
        config_mod.GENRE_OVERRIDES_PATH = tmp_path / "genre_overrides.json"

        db_mod.PERSONAL_DB_PATH = config_mod.PERSONAL_DB_PATH
        db_mod.DB_PATH = config_mod.PERSONAL_DB_PATH
        db_mod.RUNTIME_CACHE_DB_PATH = config_mod.RUNTIME_CACHE_DB_PATH
        db_mod.OPEN_CATALOG_DB_PATH = config_mod.OPEN_CATALOG_DB_PATH
        db_mod.OPEN_CATALOG_SEED_PATH = ROOT_DIR / "catalog" / "open_catalog.db.gz"
        db_mod.LEGACY_DB_PATH = config_mod.LEGACY_DB_PATH
        taxonomy_mod.GENRE_OVERRIDES_PATH = config_mod.GENRE_OVERRIDES_PATH

        db_mod.init_db()
        ds = ingest_mod.ingest_from_uploads(
            dataset_name,
            [("Streaming_History_Audio_Demo.json", raw_bytes)],
        )
        _seed_track_years(track_years)

        ds_id = int(ds["id"])
        ds_public = {**ds, "id": dataset_id}
        base_filters = analytics_mod.FilterParams(
            dataset_id=ds_id,
            start_date=ds["min_ts"][:10],
            end_date=ds["max_ts"][:10],
            min_seconds=30,
            include_skipped=False,
            shuffle_mode="all",
            media_types=["music"],
            broad_genre=None,
        )
        filters_12m = analytics_mod.FilterParams(
            dataset_id=ds_id,
            start_date="2025-07-01",
            end_date=ds["max_ts"][:10],
            min_seconds=30,
            include_skipped=False,
            shuffle_mode="all",
            media_types=["music"],
            broad_genre=None,
        )

        overview = analytics_mod.get_overview(base_filters)
        overview_12m = analytics_mod.get_overview(filters_12m)

        # Rankings across entities & metrics
        rankings: Dict[str, Any] = {}
        for entity, metrics in [
            ("tracks", ["plays", "hours", "intensity"]),
            ("artists", ["plays", "hours", "intensity"]),
            ("albums", ["plays", "hours", "album_depth", "plays_per_track"]),
        ]:
            for metric in metrics:
                rankings[f"{entity}:{metric}"] = analytics_mod.get_rankings(
                    base_filters, entity=entity, metric=metric, limit=40
                )

        rankings_artists_12m = analytics_mod.get_rankings(filters_12m, entity="artists", metric="hours", limit=30)
        rankings_tracks_12m = analytics_mod.get_rankings(filters_12m, entity="tracks", metric="hours", limit=30)
        rankings_albums_12m = analytics_mod.get_rankings(filters_12m, entity="albums", metric="hours", limit=20)

        # Genre timelines across granularities, levels & value modes
        genre_timelines: Dict[str, Any] = {}
        for gran in ("year", "quarter", "month"):
            for level in ("broad", "subgenre"):
                for mode in ("hours", "plays", "share"):
                    genre_timelines[f"{gran}:{level}:{mode}"] = analytics_mod.get_genre_timeline(
                        base_filters,
                        granularity=gran,
                        level=level,
                        top_n=80 if level == "subgenre" else 10,
                        value_mode=mode,
                        include_unclassified=False,
                    )

        # Time Machine across all 18 entities, granularities & metrics (trim month to latest 36 periods to keep bundle snappy)
        time_machine: Dict[str, Any] = {}
        for entity in ("track", "artist", "genre"):
            for gran in ("year", "quarter", "month"):
                for metric in ("hours", "plays"):
                    tm = analytics_mod.get_time_machine(
                        base_filters, granularity=gran, metric=metric, entity=entity
                    )
                    if gran == "month" and len(tm.get("periods", [])) > 36:
                        tm["periods"] = tm["periods"][-36:]
                        tm["total_periods"] = len(tm["periods"])
                    time_machine[f"{entity}:{gran}:{metric}"] = tm

        # Relationship Graph across node types, edge modes & transition intent modes
        graphs: Dict[str, Any] = {}
        for node_type in ("artist", "track", "genre"):
            for edge_mode in ("genre", "era", "transition"):
                intent_modes = ("deliberate", "non_shuffle") if edge_mode == "transition" else ("deliberate",)
                for intent_mode in intent_modes:
                    graphs[f"{node_type}:{edge_mode}:{intent_mode}"] = graph_mod.build_relationship_graph(
                        base_filters,
                        node_type=node_type,
                        edge_mode=edge_mode,
                        top_n=75,
                        min_plays=2,
                        min_edge_weight=0.05,
                        intent_mode=intent_mode,
                    )

        live_graphs_raw: Dict[str, Dict[str, Any]] = {}
        for node_type in ("artist", "track", "genre"):
            for edge_mode in ("genre", "era"):
                live_graphs_raw[f"{node_type}:{edge_mode}"] = graph_mod.build_relationship_graph(
                    filters_12m,
                    node_type=node_type,
                    edge_mode=edge_mode,
                    top_n=75,
                    min_plays=2,
                    min_edge_weight=0.05,
                )

        habits = analytics_mod.get_habits(base_filters)
        habits_12m = analytics_mod.get_habits(filters_12m)

        home_latest = home_mod.get_home_recent(dataset_id=ds_id, source="export", refresh=True)
        home_live = {
            **home_latest,
            "effective_source": "live",
            "connected": True,
            "account": {
                "spotify_user_id": "demo_listener",
                "display_name": "Demo Listener",
                "avatar_url": None,
            },
        }

        # Precompute Entity Details for all roster artists plus top tracks, albums & broad genres
        entities: Dict[str, Any] = {}
        for item in rankings["artists:hours"]["items"]:
            entities[f"artist:{item['key']}"] = analytics_mod.get_entity_detail(
                base_filters, entity_type="artist", key=item["key"]
            )
        for item in rankings["tracks:hours"]["items"][:20]:
            entities[f"track:{item['key']}"] = analytics_mod.get_entity_detail(
                base_filters, entity_type="track", key=item["key"]
            )
        for item in rankings["albums:hours"]["items"][:12]:
            entities[f"album:{item['key']}"] = analytics_mod.get_entity_detail(
                base_filters, entity_type="album", key=item["key"]
            )
        for g in overview.get("broad_genres", []):
            entities[f"genre:{g['genre']}"] = analytics_mod.get_entity_detail(
                base_filters, entity_type="genre", key=g["genre"]
            )

        # Taxonomy
        top_tax_artists = [
            {
                "artist_key": item["key"],
                "artist_name": item["name"],
                "primary_broad_genre": item.get("primary_genre") or "Unclassified",
                "broad_genres": [item["primary_genre"]] if item.get("primary_genre") else [],
                "raw_genres": item.get("raw_genres") or [],
                "source": "open_catalog",
                "plays": item["plays"],
            }
            for item in rankings["artists:plays"]["items"][:40]
        ]

        track_durations_sec = {
            f"{artist.strip().lower()}:::{track_name.strip().lower()}": dur_sec
            for artist, _era, albums in roster
            for _album, _year, tracks in albums
            for track_name, dur_sec in tracks
        }

        recommendations = _build_demo_recommendations(overview, rankings["artists:hours"])
        spotify_live = _build_demo_live_views(
            overview_12m,
            rankings_artists_12m,
            rankings_tracks_12m,
            rankings_albums_12m,
            live_graphs_raw,
            habits_12m,
            home_latest,
            track_durations_sec,
        )

        # Build a distinct historical Static Export Home snapshot (pre-July-2025 archive)
        # so toggling Live Recent <-> Static Export in Home/Recent shows clearly different sessions.
        with db_mod.db_session() as conn:
            conn.execute("DELETE FROM streams WHERE dataset_id = ? AND ts >= '2025-07-01'", (ds_id,))
        home_export = home_mod.get_home_recent(dataset_id=ds_id, source="export", refresh=True)

        # Build lightweight search index matching SearchEntityResult shape
        search_index: List[Dict[str, Any]] = []
        for item in rankings["artists:plays"]["items"]:
            search_index.append(
                {
                    "type": "artist",
                    "key": item["key"],
                    "name": item["name"],
                    "subtitle": item.get("primary_genre") or "Artist",
                    "plays": item["plays"],
                    "hours": item["hours"],
                    "image_url": _artwork_url("artist", item["name"]),
                }
            )
        for item in rankings["tracks:plays"]["items"]:
            search_index.append(
                {
                    "type": "track",
                    "key": item["key"],
                    "name": item["name"],
                    "subtitle": item["subtitle"],
                    "plays": item["plays"],
                    "hours": item["hours"],
                    "image_url": _artwork_url("track", item["name"], item["subtitle"]),
                }
            )
        for item in rankings["albums:plays"]["items"]:
            search_index.append(
                {
                    "type": "album",
                    "key": item["key"],
                    "name": item["name"],
                    "subtitle": item["subtitle"],
                    "plays": item["plays"],
                    "hours": item["hours"],
                    "image_url": _artwork_url("album", item["name"], item["subtitle"]),
                }
            )
        for g in overview.get("broad_genres", []):
            search_index.append(
                {
                    "type": "genre",
                    "key": g["genre"],
                    "name": g["genre"],
                    "subtitle": f"{g['artists']} artists",
                    "plays": g["plays"],
                    "hours": g["hours"],
                    "image_url": None,
                }
            )

        all_datasets = [ds_public] + list(extra_datasets or [])
        snapshot = _rewrite_artwork_urls(
            {
                "version": 1,
                "generated_at": "2026-07-01T12:00:00Z",
                "dataset": ds_public,
                "datasets": all_datasets,
                "dataset_snapshots": dataset_snapshots or {},
                "taxonomy": {
                    "broad_genres": taxonomy_mod.BROAD_GENRES,
                    "overrides": {"tag_to_broad": {}, "artist_overrides": {}, "ignored_tags": []},
                    "artists": top_tax_artists,
                },
                "enrichment": {
                    "running": False,
                    "status": "completed",
                    "stage": "done",
                    "processed": len(roster),
                    "total": len(roster),
                    "enriched_artists": len(roster),
                    "enriched_tracks": len(track_years),
                    "message": "Demo dataset resolved from CC0 Open Catalog.",
                    "started_at": "2026-07-01T12:00:00Z",
                    "finished_at": "2026-07-01T12:00:00Z",
                    "dataset_id": dataset_id,
                    "data_version": 1,
                    "cache": {
                        "total_artists": len(roster),
                        "tagged_artists": len(roster),
                        "artists_with_art": len(roster),
                        "scored_artists": len(roster),
                        "enriched_tracks": len(track_years),
                        "open_catalog_artists": 100000,
                        "runtime_cached_artists": 0,
                    },
                },
                "spotify_status": {
                    "client_id_configured": True,
                    "managed_by_server": True,
                    "redirect_uri": "http://127.0.0.1:8000/api/spotify/callback",
                    "required_scopes": [
                        {"scope": "user-read-private", "description": "Profile info"},
                        {"scope": "user-read-recently-played", "description": "Recent plays"},
                        {"scope": "user-top-read", "description": "Top artists & tracks"},
                    ],
                    "connected": True,
                    "account": {
                        "spotify_user_id": "demo_listener",
                        "display_name": "Demo Listener",
                        "avatar_url": None,
                        "country": "US",
                        "product": "premium",
                        "profile_url": None,
                        "scopes": ["user-read-private", "user-read-recently-played", "user-top-read"],
                        "connected_at": "2026-07-01T12:00:00Z",
                        "updated_at": "2026-07-01T12:00:00Z",
                        "expires_at": 1999999999,
                        "expires_in_seconds": 3600,
                        "has_refresh_token": True,
                        "token_valid": True,
                    },
                    "verify_error": None,
                },
                "overview": overview,
                "overview_12m": overview_12m,
                "rankings": rankings,
                "genre_timelines": genre_timelines,
                "time_machine": time_machine,
                "graphs": graphs,
                "habits": habits,
                "home": {"export": home_export, "live": home_live},
                "recommendations": recommendations,
                "spotify_live": spotify_live,
                "entities": entities,
                "search_index": search_index,
            }
        )

    output_path.parent.mkdir(parents=True, exist_ok=True)
    output_path.write_text(json.dumps(snapshot, separators=(",", ":")), encoding="utf-8")
    return output_path


def generate_all_snapshots(
    primary_path: Path = OUTPUT_PATH,
    secondary_path: Path = OUTPUT_PATH_2,
) -> Tuple[Path, Path]:
    out2 = generate_snapshot(
        secondary_path,
        dataset_id=2,
        dataset_name=DATASET_2_NAME,
        roster=CURATED_ROSTER_2,
        pairs=INTENTIONAL_PAIRS_2,
        seed=202699,
        start_year=2021,
    )
    snap2 = json.loads(out2.read_text(encoding="utf-8"))
    out1 = generate_snapshot(
        primary_path,
        dataset_id=1,
        dataset_name=DATASET_1_NAME,
        roster=CURATED_ROSTER,
        pairs=INTENTIONAL_PAIRS,
        seed=202604,
        start_year=2020,
        extra_datasets=[snap2["dataset"]],
        dataset_snapshots={"2": "/demo/snapshot-2.json"},
    )
    return out1, out2


if __name__ == "__main__":
    out1, out2 = generate_all_snapshots()
    print(f"Wrote Demo Mode snapshot 1 to {out1} ({out1.stat().st_size / 1024:.1f} KB)")
    print(f"Wrote Demo Mode snapshot 2 to {out2} ({out2.stat().st_size / 1024:.1f} KB)")
