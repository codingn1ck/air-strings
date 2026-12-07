# Air Strings 🎸✨

Draw glowing strings in mid-air with your hands, then pluck them with your fingertip to make music. Everything runs in the browser using your webcam.

![Air Strings screenshot](docs/screenshot.png)

Inspired by the MediaPipe + TouchDesigner hand-tracking demos. This version needs no TouchDesigner, no install, and no build step. It's plain HTML, Canvas and the Web Audio API, with [MediaPipe Hand Landmarker](https://ai.google.dev/edge/mediapipe/solutions/vision/hand_landmarker) doing the hand tracking.

## How to play

| Gesture | What it does |
|---|---|
| **Pinch with both hands** (thumb + index), pull apart, release | Stretches a string between your hands and pins it in place |
| **Pinch with one hand** and drag, release | Draws a string from where you started to where you let go |
| **Swipe your index fingertip** through a string | Plucks it: sound, vibration and sparks |
| Mouse: drag | Draw a string (works without a camera) |
| Mouse: move across a string | Pluck it |

**Shorter strings play higher notes.** Notes snap to the selected scale (pentatonic by default, so everything sounds good together).

Keyboard: `Z` undo · `C` clear · `M` toggle mirror · `Space` strum every string

## Run locally

Browsers only give camera access over HTTPS or `localhost`, so you need a local server. Opening the file directly won't work.

```bash
git clone https://github.com/<you>/air-strings.git
cd air-strings
python3 -m http.server 8000
# open http://localhost:8000
```

Or: `npx serve .`

## Deploy on GitHub Pages

1. Push this repo to GitHub.
2. **Settings → Pages → Build and deployment → Deploy from a branch**, pick `main` and `/ (root)`.
3. Open `https://<you>.github.io/air-strings/`. Pages serves over HTTPS, so the camera works.

## How it works

- **Hand tracking**: MediaPipe `HandLandmarker` (loaded from jsDelivr) gives 21 landmarks per hand, for up to 2 hands, every video frame. GPU delegate, with CPU fallback.
- **Pinch detection**: the thumb-to-index distance divided by palm size, with hysteresis (on < 0.32, off > 0.48) so it doesn't flicker.
- **Plucking**: each frame, the fingertip's movement from the last frame is tested for intersection with every string. Faster swipes pluck louder.
- **Sound**: a [Karplus–Strong](https://en.wikipedia.org/wiki/Karplus%E2%80%93Strong_string_synthesis) plucked-string synth, rendered into cached audio buffers, panned by screen position and sent through a generated convolution reverb.
- **Visuals**: the vibrating string is a triangle displacement peaked at the pluck point, oscillating at a rate tied to pitch and decaying over time. On top of that: additive glow passes, ruler ticks, and spark particles thrown out perpendicular to the string.

```
index.html        page + UI
styles.css        styling
src/main.js       render loop, gestures, strings, particles, UI
src/tracker.js    MediaPipe HandLandmarker wrapper (lazy-loaded)
src/audio.js      Karplus–Strong synth, scales, note mapping
```

## Tips

- Good, even lighting on your hands makes tracking much better.
- Keep both hands fully in frame when pinching.
- Up to 24 strings are kept. The oldest is removed after that.

## Privacy

The video is processed entirely on your device. Nothing is uploaded.

## License

MIT
