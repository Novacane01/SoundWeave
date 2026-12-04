# SoundWeave — Relationship Graph

The Relationship Graph explores how a listener's favorite artists, tracks, and genres connect through shared sessions, overlapping listening eras, and common genre tags across both archived exports and live Spotify activity.

## Language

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
A weighted connection between two **Entity** nodes derived from session co-listening, shared era momentum, or overlapping genres.
_Avoid_: Link, line, tie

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

**Listening Scope**:
Whether the graph reflects the listener's imported Static Export history or their Live Spotify (Last 12 Months) snapshot.
_Avoid_: Data mode, source toggle

**Audio Preview**:
A 30-second audio snippet tied to an **Entity**—an artist's top track, the track itself, or a canonical example of a genre—that plays on node hover in **Full Graph** and continuously during **Focus View** with seamless handoff between them.
_Avoid_: Hover sound, hover clip, autoplay snippet
