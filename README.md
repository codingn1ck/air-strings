# Air Strings 🎸✨

Draw glowing strings in mid-air with your hands, then pluck them with your fingertip to make music. Everything runs in the browser using your webcam.

![Air Strings screenshot](docs/screenshot.png)

Inspired by the MediaPipe + TouchDesigner hand-tracking demos. This version needs no TouchDesigner, no install, and no build step. It's plain HTML, Canvas and the Web Audio API, with [MediaPipe Hand Landmarker](https://ai.google.dev/edge/mediapipe/solutions/vision/hand_landmarker) doing the hand tracking.

## How to play

| Gesture | What it does |
|---|---|
| **Pinch with both hands** (thumb + index), pull apart, release | Stretches a string between your hands and pins it in place |
| Pinch with one hand | Nothing. Strings need both hands, so stray pinches never create one |
| **Swipe your index fingertip** through a string | Plucks it: sound, vibration and sparks |
| Mouse: drag | Draw a string (works without a camera) |
| Mouse: move across a string | Pluck it |

## Instruments

Pick one from the **instrument menu** in the toolbar. Your choice is remembered.

| Group | Instruments |
|---|---|
| **Synth** (instant, works offline) | Air Pluck, Soft Nylon, Overdrive Guitar, FM Electric Piano, Glass Bell, Analog Synth Bass |
| **Piano** | Grand, Bright, Electric Grand, Electric Piano (Rhodes), Electric Piano (FM / DX), Harpsichord |
| **Guitar** | Nylon & Steel acoustic, Jazz / Clean / Muted electric, Overdriven, Distortion, Banjo, Sitar |
| **Bass** (plays an octave lower) | Upright, Finger, Pick, Fretless, Slap, Synth Bass |
| **Plucked & Mallets** | Harp, Koto, Pizzicato Strings, Kalimba, Marimba, Vibraphone, Music Box, Celesta, Steel Drums |

Sampled instruments are real recordings. Each one downloads (about 1 MB) the first time you pick it, and the status text shows progress. Until it's ready, plucks fall back to the synth so there's never silence. Re-plucking a string cuts off its previous note, like a real string.

## Gain & volume

- **Gain** (−12 to +30 dB) is a preamp. Low settings stay clean. Push it and the sound runs into a saturation stage: first warmth, then crunch, then it tears apart. The light next to it shows how hard you're driving: grey = clean, green = warm, amber = crunch, red = tearing.
- **Vol** is a clean output level. Use it to make things louder or quieter without changing the tone.
- A safety limiter on the very last stage stops anything going over −1 dBFS, so heavy gain can't blow your speakers.
- Every sampled note is level-matched when it loads, so quiet recordings (sitar, koto, music box) sit at the same loudness as the piano.
- Both knobs are remembered. Double-click a knob to reset it.

**Shorter strings play higher notes.** Notes snap to the selected scale (pentatonic by default, so everything sounds good together).

Keyboard: `Z` undo · `C` clear · `M` toggle mirror · `Space` strum every string

## Run locally

Browsers only give camera access over HTTPS or `localhost`, so you need a local server. Opening the file directly won't work.

```bash
git clone https://github.com/codingn1ck/air-strings.git
cd air-strings
python3 -m http.server 8000
# open http://localhost:8000
```

Or: `npx serve .`

## Deploy on GitHub Pages

1. Push this repo to GitHub.
2. **Settings → Pages → Build and deployment → Deploy from a branch**, pick `main` and `/ (root)`.
3. Open `https://codingn1ck.github.io/air-strings/`. Pages serves over HTTPS, so the camera works.

## How it works

- **Hand tracking**: MediaPipe `HandLandmarker` (loaded from jsDelivr) gives 21 landmarks per hand, for up to 2 hands, every video frame. GPU delegate, with CPU fallback.
- **Pinch detection**: the thumb-to-index distance divided by palm size, with hysteresis (on < 0.32, off > 0.48) so it doesn't flicker.
- **Plucking**: each frame, the fingertip's movement from the last frame is tested for intersection with every string. Faster swipes pluck louder.
- **Sound**: the synth voices use [Karplus–Strong](https://en.wikipedia.org/wiki/Karplus%E2%80%93Strong_string_synthesis) plucks (plus a waveshaper amp for the overdrive), FM synthesis (electric piano, bell) and a filtered saw bass. Sampled instruments load real recordings, one per note, re-pitching the nearest note if one is missing. Everything is panned by screen position and sent through a generated convolution reverb.
- **Visuals**: the vibrating string is a triangle displacement peaked at the pluck point, oscillating at a rate tied to pitch and decaying over time. On top of that: additive glow passes, ruler ticks, and spark particles thrown out perpendicular to the string.

```
index.html        page + UI
styles.css        styling
src/main.js       render loop, gestures, strings, particles, UI
src/tracker.js    MediaPipe HandLandmarker wrapper (lazy-loaded)
src/audio.js      instrument catalogue, synth voices, sample loader, scales
```

## Tips

- Good, even lighting on your hands makes tracking much better.
- Keep both hands fully in frame when pinching.
- Up to 24 strings are kept. The oldest is removed after that.

## Privacy

The video is processed entirely on your device. Nothing is uploaded.

## Credits & license

Code: MIT.

Instrument samples: **FluidR3_GM** soundfont by Frank Wen, licensed [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/), served as per-note MP3s by [gleitz/midi-js-soundfonts](https://github.com/gleitz/midi-js-soundfonts).
