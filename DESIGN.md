# Design

Taste rules for this project. Add a row whenever the user states one; the check is how a reviewer or script proves it holds. The full look bible is `docs/world.md`.

| Rule | Date | The user's words | Check |
|---|---|---|---|
| An epic, vibrant 3D world, not a 2D dashboard | 2026-12-03 | "i want the game to look absolutely epic", "epic vibrant 3d world" | Critic median at least 9 on the T9 clip, and the user approves |
| Cinematic: camera beats, slow motion, light, sound | 2026-12-03 | "genuinely maximally improessive and cinematic" | Every shot-list beat in `docs/world.md` appears in the review clip and fires on its core event |
| The view only displays core state | 2026-12-03 | (project rule, D003) | Every visual state maps to a snapshot field or an event; grep `web/` for any outcome logic |
| Runs smoothly | 2026-12-03 | (project rule) | Frame p95 under 20 ms at 1080p, with no long tasks, measured by the headless frame-time probe |
