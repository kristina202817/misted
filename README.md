# Misted

A fogged-up window at night. Write on the glass with a finger.

```
npm install
npm run dev      # prints a local and a Wi-Fi URL
npm run build
```

`?renderer=2d` forces the Canvas 2D fallback.

| File | Role |
| --- | --- |
| `src/config.ts` | every tweakable value |
| `src/background.ts` | the room: lights, lamp, streaks, blurred copy |
| `src/fog.ts` | droplets, grain, final compositing |
| `src/mask.ts` | wipe mask and re-fogging |
| `src/drips.ts` | beads and running drops |
| `src/input.ts` | pointers → smoothed segments, stored strokes |
| `src/ui.ts` | wordmark, hint, buttons |
| `src/webgl.ts`, `src/canvas2d.ts` | the two renderers |
| `src/gl.ts` | WebGL2 helpers |
