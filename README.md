# Misted

A steamed-up mirror: the front camera sits behind the fog, and wiping it with a finger reveals you.
The camera image is only drawn on the page, and the microphone is only checked for breath.
Nothing is recorded or uploaded.

```
npm install
npm run dev      # prints a local and a Wi-Fi URL (https, self-signed certificate)
npm run build
```

A note travels inside its link (`#n=…`), so there is no server and nothing is stored anywhere.
The recipient breathes on the glass (or holds a button), and the writing shows up in the fog.

`?renderer=2d` forces the Canvas 2D fallback. `?debug=1` opens a tuning panel with a control for
every value in `src/config.ts` and a button that copies them as JSON.

| File | Role |
| --- | --- |
| `src/config.ts` | every tweakable value |
| `src/camera.ts` | front camera stream |
| `src/background.ts` | the reflection: camera texture, blurred copy, camera-off gradient |
| `src/fog.ts` | condensation droplets, final compositing |
| `src/field.ts` | the glass itself: fog density, pushed water, re-fogging |
| `src/drips.ts` | beads and running drops |
| `src/note.ts` | strokes ↔ link, and fitting a note to the screen |
| `src/mic.ts` | microphone → breath intensity, ignoring voices and music |
| `src/breath.ts` | how much breath is on the mirror |
| `src/bloom.ts` | the shape of a breath on glass |
| `src/input.ts` | pointers → smoothed segments, stored strokes |
| `src/debug.ts` | tuning panel, loaded only with `?debug=1` |
| `src/ui.ts` | start screens, buttons, the sheet with the link |
| `src/webgl.ts`, `src/canvas2d.ts` | the two renderers |
| `src/gl.ts` | WebGL2 helpers |
