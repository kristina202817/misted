# Misted

![A steamed-up mirror with "hi" and a heart wiped into the fog](public/og.jpg)

**[misted.vercel.app](https://misted.vercel.app)**

A fogged bathroom mirror in your browser. The front camera is your reflection, and you wipe the fog
away with a finger. Write something and send it as a link: whoever opens it sees only themselves,
until they breathe on the glass and your note appears.

Best on a phone. The camera and microphone stay on the device, and nothing is recorded. Without
them the mirror still works, with a soft gradient and a "Hold to breathe" button.

## How it works

**The fog is a density field.** There is no fog picture on top of the camera. A small GPU texture
stores how much condensation sits on every spot of the glass, how much water has been pushed aside,
and when the spot was last wiped. A finger clears it, time brings it back, and the camera is blurred
and lightened by whatever density is there. Wiped glass is the untouched camera.

**Droplets bend the light.** Each drop is a little lens: a surface normal per pixel decides which
part of the reflection you see through it. Water wiped off the glass collects below the stroke, and
once there is enough of it, it runs.

**Breath is heard, not guessed from volume.** The Web Audio API looks at the sound about 60 times a
second. Breath is louder than the room, noise-like rather than tonal, low in frequency, has no pitch
and lasts longer than a knock. That keeps most speech and music from fogging the mirror. The sound is only
measured, never stored.

**A note is a few hundred characters.** Strokes are simplified, quantized and compressed into a
short string. Sending it stores that string for 30 days in Upstash Redis, through one small Vercel
function ([`api/notes.ts`](api/notes.ts)), and the link becomes `misted.vercel.app/n/<id>`. Notes
expire on their own, there are no accounts, and each address can send 30 notes an hour. If saving
fails, the whole note goes into the link instead (`#n=…`), which never reaches a server; those
links keep working too.

Built with TypeScript, WebGL2 and Vite. No framework. A Canvas 2D version covers browsers without
WebGL2.

## Run it locally

You need [Node.js](https://nodejs.org) 22.12 or newer.

```
npm install
npm run dev
```

This prints an address for this computer and one for your phone on the same Wi-Fi. Phones only allow
the camera over https, so the server makes its own certificate: accept the browser's warning.

| Command | |
| --- | --- |
| `npm run dev` | development server over https |
| `npm run dev:local` | the same over http, for this computer only |
| `npm run build` | type-check and build into `dist/` |
| `npm run images` | redraw the link preview and icons with the app's own fog (needs Chrome) |

Locally there is no note storage, so Send makes long `#n=` links. To try short links, run
`npx vercel env pull` and then `npx vercel dev` instead.

Add `?debug=1` to the address for a tuning panel with a live breath meter and every value from
`src/config.ts`. `?renderer=2d` forces the Canvas 2D version.

Every push to `main` goes live on Vercel by itself.

## Where things are

| File | Role |
| --- | --- |
| `src/config.ts` | every tweakable value and all text |
| `src/field.ts` | the glass itself: fog density, pushed water, re-fogging |
| `src/fog.ts` | condensation droplets, final picture |
| `src/background.ts` | the reflection: camera, blurred copies, camera-off gradient |
| `src/drips.ts` | beads and running drops |
| `src/input.ts` | pointers → smooth strokes |
| `src/note.ts` | strokes ↔ text ↔ link, and fitting a note to the screen |
| `api/notes.ts` | stores notes for 30 days, rate limit |
| `src/mic.ts` | microphone → breath intensity |
| `src/breath.ts`, `src/bloom.ts` | how much breath is on the glass, and its shape |
| `src/camera.ts` | camera and microphone access |
| `src/ui.ts`, `src/style.css` | start screens, buttons, sheets |
| `src/webgl.ts`, `src/canvas2d.ts`, `src/gl.ts` | the two renderers and WebGL helpers |
| `src/debug.ts` | tuning panel, loaded only with `?debug=1` |
| `scripts/` | link preview and icons |


## Author

Designed and built by **Kristina Kyrychenko**, UI/UX designer.
Portfolio: [kristina-kyrychenko.vercel.app](https://kristina-kyrychenko.vercel.app)

© 2026 Kristina Kyrychenko. All rights reserved. See [LICENSE](LICENSE).
