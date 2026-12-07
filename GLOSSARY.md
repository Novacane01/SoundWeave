# SoundWeave

SoundWeave analyzes a listener's Spotify history across archived exports and live Spotify activity, surfacing relationship patterns, listening eras, and taste evolution.

## Language

### Shared

**Listening Scope**:
Whether a view reflects the listener's imported Static Export history or their Live Spotify (Last 12 Months) snapshot.
_Avoid_: Data mode, source toggle

**Audio Preview**:
A 30-second audio snippet tied to a track, artist, or genre—played on node hover and **Focus View** in the Relationship Graph, or on the active **Period Card** in **Time Machine**.
_Avoid_: Hover sound, hover clip, autoplay snippet

**Entity Drawer**:
The global slide-over detail panel opened when inspecting any **Entity** (artist, track, album, or genre) from anywhere in SoundWeave, showing its listening timeline, KPIs, top children, session companions, and encyclopedic info.
_Avoid_: Information window, detail modal, entity popup

**Command Palette**:
The zero-animation global overlay used to jump directly to any view, search across artists, tracks, albums, and genres, or trigger global actions from anywhere in SoundWeave.
_Avoid_: Quick jump, search modal, launcher

**Timeline Slice**:
A local date period or contiguous start–end date range selected on an **Entity**'s timeline inside **Entity Drawer** or **Graph Inspector**, filtering its KPIs and top children without modifying the app's global filters.
_Avoid_: Chart filter, date brush, local date mode

**Demo Mode**:
A read-only public showcase state of SoundWeave populated with a curated synthetic listening history so visitors can explore every view and **Audio Preview** without uploading data or connecting an account.
_Avoid_: Sandbox mode, static mode, preview site

**Hosted Mode**:
An invite-only multi-listener deployment of SoundWeave where each signed-in listener gets an isolated **Personal Store** and optional shared Spotify app access, as opposed to zero-login local solo use.
_Avoid_: Cloud mode, multi-tenant mode, server mode

### Data & Catalog

**Personal Store**:
The private storage isolated to a single listener, holding their streaming history, imported datasets, connected account credentials, recommendation feedback, and personal genre overrides.
_Avoid_: User DB, main database, private database

**Open Catalog**:
The shared, read-only, CC0-licensed reference collection of global artist metadata, genres, and baseline popularity built from public MusicBrainz and ListenBrainz dumps.
_Avoid_: Seed DB, static cache, bundled database

**Runtime Cache**:
The disposable local cache holding on-the-fly metadata and artwork lookups alongside derived view caches.
_Avoid_: Enrichment cache, temp DB, dynamic cache

### Genres & Taxonomy

**Broad Genre**:
A top-level normalized musical category (such as *Rock*, *Punk & Post-Punk*, or *Indie & Alternative*) rolled up from an artist's **Subgenre** tags and personal overrides.
_Avoid_: Parent genre, macro genre, category

**Subgenre**:
A granular genre tag (such as *post-hardcore*, *shoegaze*, or *math rock*) associated with an artist that rolls up into a **Broad Genre**.
_Avoid_: Raw tag, micro genre, granular tag

### Time Machine

**Time Machine**:
A chronological carousel view that lets the listener travel through their listening history one time period at a time, pairing each period's **Period Top Track** with its **Audio Preview** and era atmosphere.
_Avoid_: Timeline carousel, era carousel, song slider

**Period Card**:
A single time-bucket item in **Time Machine** (covering one month, quarter, or year with listening activity) displaying the period label, its **Period Top Track**, listening stats, and period context.
_Avoid_: Era card, time bucket, timeline slide

**Period Top Track**:
The #1 most listened-to track within a given **Period Card**, ranked by either total listening time or play count.
_Avoid_: Era anthem, top song, period winner

**Period Top Genre**:
The #1 **Broad Genre** across all listening in a **Period Card**, distinct from the individual **Broad Genre** of that card's featured artist or **Period Top Track**.
_Avoid_: Era genre, card genre, artist genre pill

**Journey Mode**:
An optional auto-advancing playback state in **Time Machine** that glides sequentially from one **Period Card** to the next while playing each card's **Audio Preview**.
_Avoid_: Slideshow, autoplay cruise, reel mode

### Relationship Graph

**Entity**:
A single artist, track, or genre represented as a node in the **Full Graph** or **Focus View**.
_Avoid_: Item, object, record

**Full Graph**:
The complete network of top **Entity** nodes and their connecting **Edge** relationships for the active **Listening Scope** and filters.
_Avoid_: Overview graph, main canvas, whole graph

**Focus View**:
An isolated subview centered on one selected **Entity** and its directly connected neighbors, replacing the clutter of unrelated nodes while keeping a one-step return to the **Full Graph**.
_Avoid_: Subview, zoom mode, ego view, neighborhood modal

**Cluster**:
A group of tightly connected **Entity** nodes detected automatically from **Edge** weights, which can be isolated or zoomed to as a unit.
_Avoid_: Community, group, bubble

**Edge**:
A weighted connection between two **Entity** nodes derived from **Intentional Transition** patterns, shared era momentum, or overlapping genres.
_Avoid_: Link, line, tie

**Intentional Transition**:
A directed **Edge** from one **Entity** run to the next within a listening session where the listener chose the next **Entity** outside of shuffle.
_Avoid_: Co-occurrence, session link, shuffle pair

**Edge Traversal**:
Clicking an **Edge** attached to the currently focused **Entity** to move **Focus View** directly across to the opposite **Entity**.
_Avoid_: Edge jumping, line click

**Neighbor Cross-Link**:
A secondary **Edge** connecting two neighbors of the focused **Entity** inside **Focus View**, revealing local cliques without competing with direct spokes.
_Avoid_: Cross edge, triangle line, secondary tie

**Minimap**:
A compact overview of the **Full Graph** displayed during **Focus View** or **Cluster** isolation to preserve global orientation and allow one-click return.
_Avoid_: PiP, thumbnail map, radar

**Navigation Trail**:
The ordered sequence of **Entity** nodes visited during **Focus View** exploration, supporting back, forward, and breadcrumb jumps.
_Avoid_: History stack, breadcrumbs, back stack

**Graph Inspector**:
The tabbed detail surface paired with the graph that shows an **Entity**'s connections, listening timeline, and hybrid local-plus-encyclopedic info without obscuring the graph.
_Avoid_: Side panel, detail card, right drawer

**Node Artwork**:
Circular imagery rendered inside each **Entity** node—artist portrait, track album cover, or top-artist genre mosaic—framed by a colored ring and falling back to monogram initials when unavailable.
_Avoid_: Avatar, thumbnail, node icon
