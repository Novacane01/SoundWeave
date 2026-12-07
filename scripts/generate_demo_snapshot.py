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
from typing import Any, Dict, List, Tuple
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


def _artwork_url(entity_type: str, name: str, artist: str = "") -> str:
    params = {"type": entity_type, "name": name}
    if artist:
        params["artist"] = artist
    return f"/api/artwork/image?{urlencode(params)}"


def _generate_synthetic_streams(seed: int = 202604) -> Tuple[List[Dict[str, Any]], Dict[str, int]]:
    rng = random.Random(seed)
    track_catalog: Dict[str, List[Dict[str, Any]]] = {}
    track_years: Dict[str, int] = {}

    for artist, _era, albums in CURATED_ROSTER:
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
    for a, b in INTENTIONAL_PAIRS:
        pair_next.setdefault(a, []).append(b)
        pair_next.setdefault(b, []).append(a)

    platforms = ["osx", "ios", "windows", "web_player"]
    rows: List[Dict[str, Any]] = []
    start_dt = datetime(2020, 1, 5, 9, 0, tzinfo=timezone.utc)
    end_dt = datetime(2026, 6, 30, 23, 0, tzinfo=timezone.utc)

    cur_day = start_dt
    while cur_day <= end_dt:
        year = cur_day.year
        # Build era-weighted artist pool for this year
        weighted_artists: List[str] = []
        for artist, (y0, y1), _albums in CURATED_ROSTER:
            if y0 <= year <= y1:
                # Peak in the middle/end of the artist's era window
                w = 6 if (year == y1 or year == (y0 + y1) // 2) else 4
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
            "entity_key": subtitle.lower() if entity_type == "track" else title.lower(),
        }

    vibe_items = [
        make_item("track", "Odessa", "Caribou", "Swim", "Electronic", "Warm analog synth texture echoing your Daft Punk & Boards of Canada rotation.", "vibe"),
        make_item("track", "Them Changes", "Thundercat", "Drunk", "R&B & Soul", "Connects your Flying Lotus & Anderson .Paak jazz-funk streak.", "vibe"),
        make_item("track", "Introvert", "Little Simz", "Sometimes I Might Be Introvert", "Hip-Hop & Rap", "Orchestral storytelling matching your Kendrick Lamar plays.", "vibe"),
        make_item("track", "Cherry-Coloured Funk", "Cocteau Twins", "Heaven or Las Vegas", "Indie & Alternative", "Dream-pop atmosphere echoing your Radiohead & Portishead nights.", "vibe"),
        make_item("track", "Nardis", "Bill Evans", "Explorations", "Jazz", "Late-night modal piano companion to Kind of Blue.", "vibe"),
        make_item("artist", "Four Tet", "Electronic", "", "Electronic", "Organic modular percussion bridging Aphex Twin and Boards of Canada.", "vibe"),
        make_item("artist", "Thundercat", "R&B & Soul", "", "R&B & Soul", "Virtuosic bass & neo-soul overlapping Flying Lotus and Kendrick Lamar.", "vibe"),
        make_item("artist", "BadBadNotGood", "Jazz", "", "Jazz", "Modern jazz quartet collaborating across hip-hop and soul.", "vibe"),
        make_item("artist", "Beach House", "Indie & Alternative", "", "Indie & Alternative", "Hazy nocturnal organ textures aligned with your dream-pop listens.", "vibe"),
        make_item("album", "Promises", "Floating Points", "Promises", "Electronic", "Meditative orchestral electronics with Pharoah Sanders.", "vibe"),
        make_item("album", "Sometimes I Might Be Introvert", "Little Simz", "Sometimes I Might Be Introvert", "Hip-Hop & Rap", "Widescreen narrative hip-hop with live soul orchestration.", "vibe"),
        make_item("album", "Bloom", "Beach House", "Bloom", "Indie & Alternative", "Cohesive late-night album arc built for front-to-back listening.", "vibe"),
    ]

    wildcard_items = [
        make_item("track", "Clube da Esquina No. 2", "Milton Nascimento", "Clube da Esquina", "Latin & World", "Lush 1970s Brazilian MPB harmonies far outside your usual rotation.", "wildcard"),
        make_item("track", "Chan Chan", "Buena Vista Social Club", "Buena Vista Social Club", "Latin & World", "Warm acoustic Cuban son recorded live in Havana.", "wildcard"),
        make_item("track", "Zombie", "Fela Kuti", "Zombie", "Latin & World", "Hypnotic Afrobeat horn grooves and polyrhythms.", "wildcard"),
        make_item("track", "Gnossienne No. 1", "Erik Satie", "Gymnopedies & Gnossiennes", "Classical & Instrumental", "Minimalist solo piano for quiet late-night resets.", "wildcard"),
        make_item("artist", "Fela Kuti", "Latin & World", "", "Latin & World", "Pioneer of Nigerian Afrobeat polyrhythms.", "wildcard"),
        make_item("artist", "Buena Vista Social Club", "Latin & World", "", "Latin & World", "Timeless Cuban ensemble acoustics.", "wildcard"),
        make_item("artist", "Nils Frahm", "Classical & Instrumental", "", "Classical & Instrumental", "Intimate felt piano & analog tape ambience.", "wildcard"),
        make_item("album", "Clube da Esquina", "Milton Nascimento", "Clube da Esquina", "Latin & World", "Landmark 1972 Brazilian psychedelic folk-jazz double album.", "wildcard"),
        make_item("album", "Spaces", "Nils Frahm", "Spaces", "Classical & Instrumental", "Live piano and synth recordings spanning two years.", "wildcard"),
    ]

    throwback_items = [
        make_item("track", "Glory Box", "Portishead", "Dummy", "Electronic", "From your 2020–2021 late-night trip-hop vault.", "throwback", "vault"),
        make_item("track", "Someday", "The Strokes", "Is This It", "Rock", "Heavy rotation during your 2020 indie rock peak.", "throwback", "vault"),
        make_item("track", "Kyoto", "Phoebe Bridgers", "Punisher", "Folk & Country", "Top autumn track from your 2021 listening era.", "throwback", "vault"),
        make_item("track", "Unfinished Sympathy", "Massive Attack", "Blue Lines", "Electronic", "Fresh discovery paired with your dormant Bristol sound phase.", "throwback", "new"),
        make_item("track", "Marquee Moon", "Television", "Marquee Moon", "Punk & Post-Punk", "Twin-guitar post-punk classic echoing your Talking Heads era.", "throwback", "new"),
        make_item("artist", "Portishead", "Electronic", "", "Electronic", "Core artist from your 2020–2022 era.", "throwback", "vault"),
        make_item("artist", "Television", "Punk & Post-Punk", "", "Punk & Post-Punk", "1970s New York post-punk discovery matching Talking Heads.", "throwback", "new"),
        make_item("album", "Dummy", "Portishead", "Dummy", "Electronic", "Revisit a defining 2020–2021 album.", "throwback", "vault"),
        make_item("album", "Blue Lines", "Massive Attack", "Blue Lines", "Electronic", "Essential companion to Mezzanine.", "throwback", "new"),
    ]

    def build_rec_payload(source_label: str) -> Dict[str, Any]:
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
            "available_throwback_genres": ["Punk & Post-Punk", "Folk & Country", "Rock"],
            "shelves": {
                "vibe": {
                    "id": "vibe",
                    "title": "On Your Vibe",
                    "subtitle": "Tailored to your recent Indie, Electronic, Jazz & Soul rotation",
                    "seed_artists": top_artists,
                    "items": vibe_items,
                },
                "wildcard": {
                    "id": "wildcard",
                    "title": "Outside Your Vibe",
                    "subtitle": "Contrasting Latin, Afrobeat & Solo Piano wildcards",
                    "active_genre": "Latin & World",
                    "items": wildcard_items,
                },
                "throwback": {
                    "id": "throwback",
                    "title": "Past Genre Throwback",
                    "subtitle": "Rediscoveries from your dormant 2020–2022 Trip-Hop & Post-Punk era",
                    "active_genre": "Punk & Post-Punk",
                    "peak_year": 2021,
                    "past_plays": 640,
                    "items": throwback_items,
                },
            },
            "warnings": [],
        }

    return {
        "export": build_rec_payload("export"),
        "live": build_rec_payload("live"),
    }


def _build_demo_live_views(
    overview_12m: Dict[str, Any],
    rankings_artists_12m: Dict[str, Any],
    rankings_tracks_12m: Dict[str, Any],
    rankings_albums_12m: Dict[str, Any],
    genre_timeline_12m: Dict[str, Any],
    graph_12m: Dict[str, Any],
    habits_12m: Dict[str, Any],
    home_export: Dict[str, Any],
) -> Dict[str, Any]:
    now_iso = "2026-07-01T12:00:00Z"
    account = {
        "spotify_user_id": "demo_listener",
        "display_name": "Demo Listener",
        "avatar_url": None,
    }

    def make_live_artists(items: List[Dict[str, Any]], offset: int = 0) -> List[Dict[str, Any]]:
        out = []
        shifted = items[offset:] + items[:offset]
        trends = ["up", "steady", "new", "up", "cooling", "steady"]
        for idx, it in enumerate(shifted[:30], start=1):
            out.append(
                {
                    "rank": idx,
                    "id": f"demo_a_{idx}",
                    "name": it["name"],
                    "subtitle": it.get("primary_genre") or "Indie & Alternative",
                    "image_url": _artwork_url("artist", it["name"]),
                    "primary_genre": it.get("primary_genre") or "Indie & Alternative",
                    "broad_genres": [it.get("primary_genre") or "Indie & Alternative"],
                    "raw_genres": it.get("raw_genres") or [],
                    "popularity": 74 - (idx % 25),
                    "followers": 1_800_000 - idx * 45_000,
                    "spotify_url": None,
                    "entity_key": it["key"],
                    "in_static_dataset": True,
                    "static_plays": it["plays"],
                    "trend": trends[idx % len(trends)],
                    "rank_delta": (2 if idx % 3 == 0 else (-1 if idx % 5 == 0 else 0)),
                    "compare_rank": idx + 1,
                    "compare_label": "vs 6 months",
                }
            )
        return out

    def make_live_tracks(items: List[Dict[str, Any]], offset: int = 0) -> List[Dict[str, Any]]:
        out = []
        shifted = items[offset:] + items[:offset]
        trends = ["up", "steady", "new", "steady", "cooling"]
        for idx, it in enumerate(shifted[:30], start=1):
            out.append(
                {
                    "rank": idx,
                    "id": f"demo_t_{idx}",
                    "name": it["name"],
                    "subtitle": it["subtitle"],
                    "album_name": it.get("album_name") or "",
                    "image_url": _artwork_url("track", it["name"], it["subtitle"]),
                    "primary_genre": it.get("primary_genre") or "Indie & Alternative",
                    "raw_genres": it.get("raw_genres") or [],
                    "popularity": 71 - (idx % 22),
                    "duration_ms": 248000,
                    "release_year": it.get("release_year") or 2015,
                    "spotify_url": None,
                    "entity_key": it["key"],
                    "in_static_dataset": True,
                    "static_plays": it["plays"],
                    "trend": trends[idx % len(trends)],
                    "rank_delta": (1 if idx % 2 == 0 else 0),
                    "compare_rank": idx + 1,
                    "compare_label": "vs 6 months",
                }
            )
        return out

    def make_live_albums(items: List[Dict[str, Any]], offset: int = 0) -> List[Dict[str, Any]]:
        out = []
        shifted = items[offset:] + items[:offset]
        for idx, it in enumerate(shifted[:20], start=1):
            out.append(
                {
                    "rank": idx,
                    "id": f"demo_al_{idx}",
                    "name": it["name"],
                    "subtitle": it["subtitle"],
                    "image_url": _artwork_url("album", it["name"], it["subtitle"]),
                    "primary_genre": it.get("primary_genre") or "Indie & Alternative",
                    "release_year": it.get("release_year") or 2015,
                    "track_count": it.get("unique_tracks") or 3,
                    "best_track_rank": idx,
                    "score": round(float(it.get("hours") or 5.0) * 10, 1),
                    "popularity": 72 - (idx % 20),
                    "spotify_url": None,
                    "entity_key": it["key"],
                    "in_static_dataset": True,
                    "static_plays": it["plays"],
                }
            )
        return out

    recent_plays = [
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

    broad_total = sum(g["plays"] for g in overview_12m.get("broad_genres", [])) or 1
    broad_genres = [
        {
            "genre": g["genre"],
            "score": g["plays"],
            "artists": g["artists"],
            "share": round(g["plays"] / broad_total, 4),
        }
        for g in overview_12m.get("broad_genres", [])
    ]

    decades_total = sum(d["plays"] for d in overview_12m.get("decades", [])) or 1
    decades = [
        {
            "decade": d["decade"],
            "count": d["plays"],
            "share": round(d["plays"] / decades_total, 4),
        }
        for d in overview_12m.get("decades", [])
    ]

    overviews_by_range: Dict[str, Any] = {}
    range_meta = [
        ("short_term", "Last 4 Weeks", 2),
        ("medium_term", "Last 6 Months", 1),
        ("long_term", "Last ~12 Months", 0),
    ]
    for r_key, r_label, off in range_meta:
        la = make_live_artists(rankings_artists_12m.get("items", []), offset=off)
        lt = make_live_tracks(rankings_tracks_12m.get("items", []), offset=off)
        lal = make_live_albums(rankings_albums_12m.get("items", []), offset=off)
        overviews_by_range[r_key] = {
            "connected": True,
            "time_range": r_key,
            "time_range_label": r_label,
            "fetched_at": now_iso,
            "from_cache": True,
            "warnings": [],
            "account": account,
            "kpis": {
                "top_artists_count": len(la),
                "top_tracks_count": len(lt),
                "top_albums_count": len(lal),
                "top_genre": broad_genres[0]["genre"] if broad_genres else "Indie & Alternative",
                "top_genre_share": broad_genres[0]["share"] if broad_genres else 0.25,
                "tagged_artists_count": len(la),
                "avg_popularity": 68.4,
                "uniqueness_score": overview_12m.get("kpis", {}).get("uniqueness_score") or 64,
                "uniqueness_label": overview_12m.get("kpis", {}).get("uniqueness_label") or "Crate Digger",
                "obscurity_score": overview_12m.get("kpis", {}).get("obscurity_score") or 58,
                "genre_diversity_score": overview_12m.get("kpis", {}).get("genre_diversity_score") or 79,
                "popularity_source": "open_catalog",
                "new_discoveries_count": 6,
                "median_release_year": 2012,
                "avg_release_year": 2006.4,
                "decades_count": len(decades),
                "recent_plays_archived": len(recent_plays),
            },
            "uniqueness": overview_12m.get("uniqueness"),
            "broad_genres": broad_genres,
            "decades": decades,
            "top_artists": la,
            "top_tracks": lt,
            "top_albums": lal,
            "recent_plays": recent_plays,
        }

    # Live genre comparison across 3 Spotify windows
    series = genre_timeline_12m.get("series", [])[:8]
    live_genre_timeline = {
        "connected": True,
        "fetched_at": now_iso,
        "from_cache": True,
        "warnings": [],
        "level": "broad",
        "parent_genre": None,
        "value_mode": "share",
        "series": series,
        "timeline": [
            {
                "period": "Last ~12 Months",
                "time_range": "long_term",
                **{g: round(max(0.03, 0.28 - idx * 0.03), 3) for idx, g in enumerate(series)},
            },
            {
                "period": "Last 6 Months",
                "time_range": "medium_term",
                **{g: round(max(0.03, 0.25 - ((idx + 1) % len(series)) * 0.025), 3) for idx, g in enumerate(series)},
            },
            {
                "period": "Last 4 Weeks",
                "time_range": "short_term",
                **{g: round(max(0.03, 0.27 - ((idx + 2) % len(series)) * 0.028), 3) for idx, g in enumerate(series)},
            },
        ],
        "summary": [
            {"genre": g, "value": round(100 - idx * 10, 1), "share": round(max(0.04, 0.24 - idx * 0.025), 3)}
            for idx, g in enumerate(series)
        ],
        "coverage": genre_timeline_12m.get("coverage", {"classified_streams": 100, "total_streams": 100, "ratio": 1.0}),
        "risers": [
            {"genre": series[0], "short_share": 0.26, "long_share": 0.19, "delta": 0.07}
        ] if series else [],
        "coolers": [
            {"genre": series[-1], "short_share": 0.05, "long_share": 0.11, "delta": -0.06}
        ] if len(series) > 1 else [],
    }

    live_graph = {
        **graph_12m,
        "connected": True,
        "fetched_at": now_iso,
        "from_cache": True,
        "warnings": [],
    }

    live_habits = {
        "connected": True,
        "fetched_at": now_iso,
        "from_cache": True,
        "warnings": [],
        "recent_plays_count": len(recent_plays),
        "saved_tracks_sampled": 50,
        "heatmap": habits_12m.get("heatmap", []),
        "kpis": {
            "recent_plays_archived": len(recent_plays),
            "peak_hour": 21,
            "peak_day": "Fri",
            "avg_track_minutes": 4.1,
            "explicit_rate": 0.24,
            "repeat_rate": 0.31,
            "rising_artists_count": 7,
            "mainstay_artists_count": 14,
            "uniqueness_score": overview_12m.get("kpis", {}).get("uniqueness_score") or 64,
            "uniqueness_label": overview_12m.get("kpis", {}).get("uniqueness_label") or "Crate Digger",
        },
        "popularity_buckets": [
            {"bucket": "0–25 Underground", "count": 4},
            {"bucket": "26–50 Niche", "count": 9},
            {"bucket": "51–75 Rising/Mid", "count": 21},
            {"bucket": "76–100 Mainstream", "count": 16},
        ],
        "release_decades": decades,
        "rising_artists": [
            {
                "name": a["name"],
                "image_url": a["image_url"],
                "primary_genre": a["primary_genre"],
                "short_rank": a["rank"],
                "long_rank": a["rank"] + 5,
                "rank_delta": 5,
                "status": "rising",
                "entity_key": a["entity_key"],
            }
            for a in overviews_by_range["short_term"]["top_artists"][:8]
        ],
        "mainstay_artists": [
            {
                "name": a["name"],
                "image_url": a["image_url"],
                "primary_genre": a["primary_genre"],
                "short_rank": a["rank"],
                "medium_rank": a["rank"],
                "long_rank": a["rank"],
                "entity_key": a["entity_key"],
            }
            for a in overviews_by_range["long_term"]["top_artists"][:8]
        ],
        "cooling_artists": [
            {
                "name": a["name"],
                "image_url": a["image_url"],
                "primary_genre": a["primary_genre"],
                "long_rank": a["rank"],
                "entity_key": a["entity_key"],
            }
            for a in overviews_by_range["long_term"]["top_artists"][10:16]
        ],
        "recent_repeat_tracks": [
            {
                "track_name": t["name"],
                "artist_name": t["subtitle"],
                "album_name": t["album_name"],
                "image_url": t["image_url"],
                "plays": max(2, 6 - idx),
                "last_played": now_iso,
            }
            for idx, t in enumerate(overviews_by_range["short_term"]["top_tracks"][:6])
        ],
        "saved_library_recency": [
            {"year_month": "2026-01", "count": 6},
            {"year_month": "2026-02", "count": 8},
            {"year_month": "2026-03", "count": 11},
            {"year_month": "2026-04", "count": 9},
            {"year_month": "2026-05", "count": 7},
            {"year_month": "2026-06", "count": 9},
        ],
    }

    return {
        "overview": overviews_by_range,
        "genres": live_genre_timeline,
        "graph": live_graph,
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


def generate_snapshot(output_path: Path = OUTPUT_PATH) -> Path:
    rows, track_years = _generate_synthetic_streams()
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
            "Demo Listener (2020–2026)",
            [("Streaming_History_Audio_Demo.json", raw_bytes)],
        )
        _seed_track_years(track_years)

        ds_id = int(ds["id"])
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
            ("albums", ["plays", "hours", "album_depth"]),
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
                        top_n=10,
                        value_mode=mode,
                        include_unclassified=False,
                    )
        genre_timeline_12m = analytics_mod.get_genre_timeline(
            filters_12m, granularity="quarter", level="broad", top_n=10, value_mode="share"
        )

        # Time Machine across entities, granularities & metrics (trim month to latest 36 periods to keep bundle snappy)
        time_machine: Dict[str, Any] = {}
        for entity in ("track", "artist", "genre"):
            for gran in ("year", "quarter", "month"):
                for metric in ("hours", "plays"):
                    if gran == "month" and metric == "plays" and entity != "track":
                        continue
                    tm = analytics_mod.get_time_machine(
                        base_filters, granularity=gran, metric=metric, entity=entity
                    )
                    if gran == "month" and len(tm.get("periods", [])) > 36:
                        tm["periods"] = tm["periods"][-36:]
                        tm["total_periods"] = len(tm["periods"])
                    time_machine[f"{entity}:{gran}:{metric}"] = tm

        # Relationship Graph across node types & edge modes
        graphs: Dict[str, Any] = {}
        for node_type in ("artist", "track", "genre"):
            for edge_mode in ("genre", "era", "transition"):
                if node_type == "genre" and edge_mode == "genre":
                    continue
                graphs[f"{node_type}:{edge_mode}:deliberate"] = graph_mod.build_relationship_graph(
                    base_filters,
                    node_type=node_type,
                    edge_mode=edge_mode,
                    top_n=75,
                    min_plays=3,
                    min_edge_weight=0.10,
                    intent_mode="deliberate",
                )
        graph_12m = graph_mod.build_relationship_graph(
            filters_12m, node_type="artist", edge_mode="genre", top_n=40, min_plays=2, min_edge_weight=0.10
        )

        habits = analytics_mod.get_habits(base_filters)
        habits_12m = analytics_mod.get_habits(filters_12m)

        home_export = home_mod.get_home_recent(dataset_id=ds_id, source="export", refresh=True)
        home_live = {
            **home_export,
            "effective_source": "live",
            "connected": True,
            "account": {
                "spotify_user_id": "demo_listener",
                "display_name": "Demo Listener",
                "avatar_url": None,
            },
        }

        # Precompute Entity Details for top artists, tracks, albums & broad genres
        entities: Dict[str, Any] = {}
        for item in rankings["artists:hours"]["items"][:20]:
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
        for g in overview.get("broad_genres", [])[:12]:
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

        recommendations = _build_demo_recommendations(overview, rankings["artists:hours"])
        spotify_live = _build_demo_live_views(
            overview_12m,
            rankings_artists_12m,
            rankings_tracks_12m,
            rankings_albums_12m,
            genre_timeline_12m,
            graph_12m,
            habits_12m,
            home_export,
        )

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

        snapshot = _rewrite_artwork_urls(
            {
                "version": 1,
                "generated_at": "2026-07-01T12:00:00Z",
                "dataset": ds,
                "taxonomy": {
                    "broad_genres": taxonomy_mod.BROAD_GENRES,
                    "overrides": {"tag_to_broad": {}, "artist_overrides": {}, "ignored_tags": []},
                    "artists": top_tax_artists,
                },
                "enrichment": {
                    "running": False,
                    "status": "completed",
                    "stage": "done",
                    "processed": len(CURATED_ROSTER),
                    "total": len(CURATED_ROSTER),
                    "enriched_artists": len(CURATED_ROSTER),
                    "enriched_tracks": len(track_years),
                    "message": "Demo dataset resolved from CC0 Open Catalog.",
                    "started_at": "2026-07-01T12:00:00Z",
                    "finished_at": "2026-07-01T12:00:00Z",
                    "dataset_id": ds_id,
                    "data_version": 1,
                    "cache": {
                        "total_artists": len(CURATED_ROSTER),
                        "tagged_artists": len(CURATED_ROSTER),
                        "artists_with_art": len(CURATED_ROSTER),
                        "scored_artists": len(CURATED_ROSTER),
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


if __name__ == "__main__":
    out = generate_snapshot()
    size_kb = out.stat().st_size / 1024
    print(f"Wrote Demo Mode snapshot to {out} ({size_kb:.1f} KB)")
