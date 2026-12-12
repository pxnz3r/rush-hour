# Looks

Each folder here is one complete look for the same store: scene, camera, lights, materials and post. `main.js` picks one with `?look=<name>` and owns the renderer, the data source, the HUD and `window.__cook`.

A look exports one function:

```js
export async function createLook({ renderer, layout, params, THREE }) {
  return {
    scene, camera,
    setCamera(pos, target, fov),   // used by cook/shots.json
    setParams(params),             // optional: shot-specific params (camera beat, grade, quality)
    resize(width, height),
    update(state, t, dt),          // state from state/world-state.js; t = world time in seconds
    render(),                      // draw one frame (may use an EffectComposer)
  };
}
```

Rules:

- `update` only displays `state`. Never decide an outcome (D003). A beat (camera move, slow motion, flash) starts from an event in `state.recentEvents`, never from a timer.
- Deterministic: the frame depends only on `state` and `t`. Seed every random number; never read `performance.now()` or `Math.random()` inside `update` or `render`.
- Positions come from `layout.js`, so every look shows the same store.
