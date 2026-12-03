# The world: Rush Hour

Design specification for the Three.js 3D view (`web/`). Every on-screen state is driven by snapshots and events from `rushhour.serve` or a recorded replay JSON under `web/public/replays/`.

## Implemented looks

`web/src/main.js` selects a look module with `?look=<name>`:

- **`diorama` (default):** Stylized isometric pixel-diorama supermarket (`web/src/looks/diorama/`) built from procedural Three.js geometry and a palette-snapped pixel post pass (ported from `sloemo01/diorama`, MIT). Runs at 16.8 ms p95 on integrated graphics and renders live or looping replays (`?look=diorama&replay=demo`).
- **`trailer`:** Dark PBR alternative (`web/src/looks/trailer/`) using CC0 Poly Haven textures, HDRI lighting, and Quaternius rigged figures.
- **`grey`:** Minimal greybox layout (`web/src/looks/grey/`) for debugging coordinates and bridge snapshots.

## Premise

A neon supermarket at night, during the rush. You are the chaos manager: you throw rushes, failed cards and cancellations at the store and try to break it. The store never breaks, and the camera shows you why.

## Rules

- **The core decides; the view shows.** Every on-screen state comes from a core snapshot or event. The view never invents an outcome, so whatever you see can be used as test evidence.
- **Make the OS concepts visible.** Locks, semaphores, queues and threads are objects in the scene, not only HUD numbers.
- **Every beat has a cause.** Camera cuts, slow motion and sound fire on core events (`reserved`, `rejected`, `late_payment_ignored`, ...), never on a timer.

## Set

- The store floor has 8 shelf islands, one per product. Each has a glowing counter showing available / reserved.
- The last unit of a product sits on a lit plinth, with a pulsing halo while the product is down to 1.
- The payment gate is an arch of light: amber spin while pending, green pass, red fail, a cracked-glass flash on timeout.
- The packing bay has 3 benches (the semaphore), with lit sockets above them. Orders waiting for a bench line up behind a light rope.
- The dispatch dock: vans pull out; a dispatched parcel gets a seal stamp.
- Outside: rain on the glass, a wet street reflecting the neon, the city skyline.

## Cast

- Customers are stylized low-poly figures, one colour per customer thread. Each order is a glowing basket they carry.
- Staff are the 6 packers in hi-vis. The 3 working at benches are lit; the others wait in the semaphore line.

## Planned cinematic pass (Phase 6)

The following X-ray overlays, camera cuts, and audio cues are the target specification for Phase 6 (not yet wired into the default diorama build):

### X-ray mode (the analysis view)

- Each thread becomes a light trail across the stages it visits.
- Each product lock is a padlock above its shelf: open when free; closed and tinted with the owner's colour when held; a short queue of ghost figures when threads are waiting.
- The semaphore is 3 sockets with a counter and the wait queue beside them.
- A thin HUD shows the invariants live: I1 to I7 as green ticks; one would turn red if it ever broke.

## Shot list (cinematic beats)

| Beat | Trigger | Shot |
|---|---|---|
| Opening | App load | A slow crane shot through the rain into the store, ending on the manager's console |
| Last-unit race | `race` command | Push in on the plinth; slow motion as hands converge; the winner's basket flashes; the losers turn red and the camera holds a beat |
| Card declined | `payment_failed` | Whip pan to the gate, red burst, the basket's items fly back to their shelves (the release) |
| Late payment ignored | `late_payment_ignored` | A green "PAID" ticket shatters against the cancelled order's seal |
| Rush hour | `rush(n)` | Doors burst open, the crowd floods in, wide overhead shot, counters spin |
| Station full | Semaphore wait queue > 0 | Low angle on the light rope and the waiting staff |
| Closing time | `shutdown` | Shutters roll down, the queues drain on camera, the outcomes file prints as a long receipt |

## Rendering

- Three.js with the WebGL renderer, HDR pipeline, AgX or ACES tone mapping, bloom, depth of field on cinematic beats, an SSAO pass, and fog with light shafts.
- Frame budget: p95 frame time under 20 ms at 1080p on this machine, with no long tasks. Effects get a quality toggle with a fallback.
- Sound: rain bed, shop hum, gate tones, a heavy shutter on closing.
