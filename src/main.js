import { StringSynth, lengthToMidi, midiToName, midiToFreq, INSTRUMENTS } from './audio.js?v=7';
import { createTracker } from './tracker.js?v=7';

// ---------------------------------------------------------------------------
// Setup
// ---------------------------------------------------------------------------
const canvas = document.getElementById('stage');
const ctx = canvas.getContext('2d');
const video = document.getElementById('cam');
const statusEl = document.getElementById('status');
const $ = (id) => document.getElementById(id);

const synth = new StringSynth();
let tracker = null;
let W = 0, H = 0, DPR = 1;

const settings = {
  scale: 'pentatonic',
  showSkeleton: true,
  showCamera: true,
  mirror: true,
};

const HAND_CONNECTIONS = [
  [0, 1], [1, 2], [2, 3], [3, 4],
  [0, 5], [5, 6], [6, 7], [7, 8],
  [5, 9], [9, 10], [10, 11], [11, 12],
  [9, 13], [13, 14], [14, 15], [15, 16],
  [13, 17], [0, 17], [17, 18], [18, 19], [19, 20],
];

const PINCH_ON = 0.32;   // pinch distance / palm size
const PINCH_OFF = 0.48;
const MIN_STRING_PX = 70;
const MAX_STRINGS = 24;

function resize() {
  DPR = Math.min(window.devicePixelRatio || 1, 2);
  W = window.innerWidth;
  H = window.innerHeight;
  canvas.width = Math.floor(W * DPR);
  canvas.height = Math.floor(H * DPR);
  ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
}
window.addEventListener('resize', resize);
resize();

// ---------------------------------------------------------------------------
// Geometry helpers
// ---------------------------------------------------------------------------
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const lerp = (a, b, t) => a + (b - a) * t;
const diag = () => Math.hypot(W, H);

/** Video is drawn "cover"-fitted; map normalised landmark -> screen px. */
function coverRect() {
  const vw = video.videoWidth || 1280, vh = video.videoHeight || 720;
  const s = Math.max(W / vw, H / vh);
  const dw = vw * s, dh = vh * s;
  return { x: (W - dw) / 2, y: (H - dh) / 2, w: dw, h: dh };
}
function toScreen(lm, r) {
  const nx = settings.mirror ? 1 - lm.x : lm.x;
  return { x: r.x + nx * r.w, y: r.y + lm.y * r.h };
}

/** Signed side of point p relative to line a->b. */
const side = (a, b, p) => (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x);

/** Segment p1->p2 vs a->b intersection; returns t along a->b or -1. */
function segIntersect(a, b, p1, p2) {
  const d1 = side(a, b, p1), d2 = side(a, b, p2);
  if ((d1 > 0) === (d2 > 0) || d1 === d2) return -1;
  const e1 = side(p1, p2, a), e2 = side(p1, p2, b);
  if ((e1 > 0) === (e2 > 0)) return -1;
  return e1 / (e1 - e2);
}

// ---------------------------------------------------------------------------
// Strings
// ---------------------------------------------------------------------------
// Stored in normalised screen coordinates so they survive window resizes.
const strings = [];
let nextHue = 180;

function makeString(aPx, bPx) {
  const len = dist(aPx, bPx);
  const midi = lengthToMidi(len / diag(), settings.scale);
  const s = {
    a: { x: aPx.x / W, y: aPx.y / H },
    b: { x: bPx.x / W, y: bPx.y / H },
    midi,
    hue: nextHue,
    energy: 0,
    pluckT: 0.5,
    phase: 0,
    born: performance.now(),
    cooldown: new Map(),
  };
  nextHue = (nextHue + 47) % 360;
  return s;
}
function addString(aPx, bPx) {
  if (dist(aPx, bPx) < MIN_STRING_PX) return;
  const s = makeString(aPx, bPx);
  strings.push(s);
  if (strings.length > MAX_STRINGS) strings.shift();
  pluckString(s, 0.5, 0.45);
}
function retuneAll() {
  for (const s of strings) {
    const len = dist(px(s.a), px(s.b));
    s.midi = lengthToMidi(len / diag(), settings.scale);
  }
}
const px = (n) => ({ x: n.x * W, y: n.y * H });

function pluckString(s, t, velocity) {
  s.energy = Math.min(1.4, s.energy * 0.4 + 0.5 + velocity);
  s.pluckT = Math.min(0.92, Math.max(0.08, t));
  s.phase = 0;
  const a = px(s.a), b = px(s.b);
  const p = { x: lerp(a.x, b.x, t), y: lerp(a.y, b.y, t) };
  synth.pluck(s.midi, velocity, (p.x / W) * 2 - 1, s);
  burst(p, s.hue, 18 + Math.floor(velocity * 30), a, b);
}

/** Try plucking every string with a moving point (fingertip or mouse). */
function tryPluck(key, prev, cur, now) {
  if (!prev) return;
  const speed = dist(prev, cur);
  if (speed < 1.5) return;
  for (const s of strings) {
    const a = px(s.a), b = px(s.b);
    const t = segIntersect(a, b, prev, cur);
    if (t < 0.02 || t > 0.98) continue;
    const last = s.cooldown.get(key) || 0;
    if (now - last < 140) continue;
    s.cooldown.set(key, now);
    const vel = Math.min(1, speed / 45);
    pluckString(s, t, vel);
  }
}

// ---------------------------------------------------------------------------
// Particles (sparks)
// ---------------------------------------------------------------------------
const particles = [];
function burst(p, hue, n, a, b) {
  // sparks fly roughly perpendicular to the string
  let nx = 0, ny = -1;
  if (a && b) {
    const L = dist(a, b) || 1;
    nx = -(b.y - a.y) / L; ny = (b.x - a.x) / L;
  }
  for (let i = 0; i < n; i++) {
    const dir = Math.random() < 0.5 ? 1 : -1;
    const sp = 1.5 + Math.random() * 7;
    const jitter = (Math.random() - 0.5) * 2.2;
    particles.push({
      x: p.x, y: p.y,
      vx: (nx * dir + (a ? (b.x - a.x) / dist(a, b) : 0) * jitter) * sp,
      vy: (ny * dir + (a ? (b.y - a.y) / dist(a, b) : 0) * jitter) * sp,
      life: 1, decay: 0.012 + Math.random() * 0.03,
      hue: hue + (Math.random() - 0.5) * 40,
    });
  }
  if (particles.length > 1500) particles.splice(0, particles.length - 1500);
}
function sparkle(p, hue, n = 2) {
  for (let i = 0; i < n; i++) {
    const ang = Math.random() * Math.PI * 2, sp = 0.5 + Math.random() * 3;
    particles.push({ x: p.x, y: p.y, vx: Math.cos(ang) * sp, vy: Math.sin(ang) * sp,
      life: 1, decay: 0.03 + Math.random() * 0.04, hue });
  }
}
function updateParticles() {
  for (let i = particles.length - 1; i >= 0; i--) {
    const q = particles[i];
    q.x += q.vx; q.y += q.vy;
    q.vx *= 0.95; q.vy = q.vy * 0.95 + 0.06;
    q.life -= q.decay;
    if (q.life <= 0) particles.splice(i, 1);
  }
}
function drawParticles() {
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  ctx.lineCap = 'round';
  for (const q of particles) {
    ctx.strokeStyle = `hsla(${q.hue}, 100%, ${70 + q.life * 25}%, ${q.life})`;
    ctx.lineWidth = 1.2 + q.life;
    ctx.beginPath();
    ctx.moveTo(q.x, q.y);
    ctx.lineTo(q.x - q.vx * 2.2, q.y - q.vy * 2.2);
    ctx.stroke();
  }
  ctx.restore();
}

// ---------------------------------------------------------------------------
// String rendering
// ---------------------------------------------------------------------------
function drawString(a, b, opts) {
  const { hue = 0, energy = 0, pluckT = 0.5, phase = 0, label = null, draft = false, alpha = 1 } = opts;
  const L = dist(a, b);
  if (L < 2) return;
  const ux = (b.x - a.x) / L, uy = (b.y - a.y) / L;
  const nx = -uy, ny = ux;

  // vibration: triangle shape peaked at pluck point, oscillating & decaying
  const amp = energy * Math.min(26, L * 0.06) * Math.cos(phase);
  const segs = Math.max(12, Math.floor(L / 10));
  const pts = [];
  for (let i = 0; i <= segs; i++) {
    const t = i / segs;
    const shape = t < pluckT ? t / pluckT : (1 - t) / (1 - pluckT);
    // add a 2nd harmonic wobble for liveliness
    const wob = Math.sin(t * Math.PI * 2) * Math.sin(phase * 2.03) * 0.25;
    const d = amp * (shape + wob * energy);
    pts.push({ x: a.x + ux * L * t + nx * d, y: a.y + uy * L * t + ny * d });
  }

  const glow = Math.min(1, energy);
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.lineCap = 'round';

  // glow pass
  if (glow > 0.02 || draft) {
    ctx.globalCompositeOperation = 'lighter';
    const g = draft ? 0.7 : glow;
    for (const [w, al] of [[14, 0.08], [7, 0.2], [3.5, 0.5]]) {
      ctx.strokeStyle = `hsla(${hue}, 100%, 65%, ${al * g})`;
      ctx.lineWidth = w;
      polyline(pts);
    }
    ctx.globalCompositeOperation = 'source-over';
  }

  // core line
  ctx.strokeStyle = glow > 0.05 ? `hsl(${hue}, 100%, ${85 + glow * 15}%)` : 'rgba(255,255,255,0.92)';
  ctx.lineWidth = 1.6 + glow * 1.4;
  polyline(pts);

  // tick marks (fret-like ruler ticks)
  ctx.strokeStyle = 'rgba(255,255,255,0.75)';
  ctx.lineWidth = 1;
  const spacing = 22;
  const nTicks = Math.floor(L / spacing);
  ctx.beginPath();
  for (let i = 1; i < nTicks; i++) {
    const t = (i * spacing) / L;
    const k = Math.round(t * segs);
    const p = pts[Math.min(segs, k)];
    const tl = i % 5 === 0 ? 7 : 4;
    ctx.moveTo(p.x, p.y);
    ctx.lineTo(p.x - nx * tl, p.y - ny * tl);
  }
  ctx.stroke();

  // end caps: perpendicular bars + pin circles
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = 'rgba(255,255,255,0.95)';
  for (const p of [a, b]) {
    ctx.beginPath();
    ctx.moveTo(p.x + nx * 9, p.y + ny * 9);
    ctx.lineTo(p.x - nx * 9, p.y - ny * 9);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(p.x, p.y, 3, 0, Math.PI * 2);
    ctx.stroke();
  }

  if (label) drawNoteLabel(a, b, nx, ny, label, hue, glow, draft, opts.sub);
  ctx.restore();
}

/** Note name in a pill at the string's midpoint, on the side away from the ticks. */
function drawNoteLabel(a, b, nx, ny, label, hue, glow, draft, sub) {
  const size = draft ? 22 : 15 + glow * 5; // grows briefly when plucked
  const off = draft ? 40 : 28;
  // keep the label above the string where possible
  const sgn = ny > 0 ? -1 : 1;
  const cx = (a.x + b.x) / 2 + nx * off * sgn;
  const cy = (a.y + b.y) / 2 + ny * off * sgn;

  ctx.save();
  ctx.globalCompositeOperation = 'source-over';
  ctx.globalAlpha = 1;
  ctx.shadowBlur = 0;
  ctx.font = `600 ${size}px ui-sans-serif, system-ui, -apple-system, sans-serif`;
  const tw = ctx.measureText(label).width;
  let subW = 0;
  if (sub) {
    ctx.font = `400 ${Math.round(size * 0.55)}px ui-monospace, Menlo, monospace`;
    subW = ctx.measureText(sub).width + 8;
  }
  const padX = size * 0.5, h = size * 1.45, w = tw + subW + padX * 2;

  ctx.fillStyle = `rgba(8, 10, 16, ${draft ? 0.75 : 0.55 + glow * 0.2})`;
  ctx.strokeStyle = `hsla(${hue}, 100%, 70%, ${draft ? 0.9 : 0.35 + glow * 0.65})`;
  ctx.lineWidth = 1.2;
  roundRect(cx - w / 2, cy - h / 2, w, h, h / 2);
  ctx.fill();
  ctx.stroke();

  ctx.textBaseline = 'middle';
  ctx.font = `600 ${size}px ui-sans-serif, system-ui, -apple-system, sans-serif`;
  ctx.fillStyle = `hsl(${hue}, 100%, ${82 + glow * 18}%)`;
  ctx.fillText(label, cx - w / 2 + padX, cy + 1);
  if (sub) {
    ctx.font = `400 ${Math.round(size * 0.55)}px ui-monospace, Menlo, monospace`;
    ctx.fillStyle = 'rgba(255,255,255,0.6)';
    ctx.fillText(sub, cx - w / 2 + padX + tw + 8, cy + 1);
  }
  ctx.restore();
}
function roundRect(x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}
function polyline(pts) {
  ctx.beginPath();
  ctx.moveTo(pts[0].x, pts[0].y);
  for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
  ctx.stroke();
}

// ---------------------------------------------------------------------------
// Hands: pinch state machine
// ---------------------------------------------------------------------------
// handState keyed by handedness label ("Left"/"Right")
const handState = new Map();
let draft = null;           // { a, b, mode, midi }
let lastDraftMidi = null;

function getHand(key) {
  if (!handState.has(key)) handState.set(key, { pinching: false, consumed: false, start: null, pos: null, tipPrev: null, seen: 0 });
  return handState.get(key);
}

function processHands(hands, now) {
  const r = coverRect();
  const present = new Set();

  for (const h of hands) {
    const key = h.label;
    present.add(key);
    const st = getHand(key);
    st.seen = now;
    const pts = h.landmarks.map((lm) => toScreen(lm, r));
    st.pts = pts;
    const palm = dist(pts[0], pts[9]) || 1;
    const pinchD = dist(pts[4], pts[8]) / palm;
    const mid = { x: (pts[4].x + pts[8].x) / 2, y: (pts[4].y + pts[8].y) / 2 };

    if (!st.pinching && pinchD < PINCH_ON) {
      st.pinching = true; st.start = mid; st.consumed = false;
    } else if (st.pinching && pinchD > PINCH_OFF) {
      st.pinching = false; st.consumed = false;
    }
    st.pos = mid;

    // index fingertip plucks when not pinching
    const tip = pts[8];
    if (!st.pinching) tryPluck('hand-' + key, st.tipPrev, tip, now);
    st.tipPrev = tip;
  }

  // drop hands not seen this frame
  for (const [key, st] of handState) {
    if (!present.has(key)) { st.pinching = false; st.tipPrev = null; st.pts = null; }
  }

  updateDraft(now);
}

function updateDraft(now) {
  const pinchers = [...handState.values()].filter((s) => s.pinching && !s.consumed);
  let next = null;

  // Strings are created ONLY with a two-hand pinch. A single-hand pinch does nothing,
  // so a stray pinch with one hand can never draw a string by accident.
  if (pinchers.length >= 2) {
    next = { a: pinchers[0].pos, b: pinchers[1].pos, mode: 'two', owners: pinchers.slice(0, 2) };
  }

  if (draft && !next) {
    // either hand released → commit the string
    addString(draft.a, draft.b);
    // the hand that is still pinching must open before it can help make another string
    for (const o of draft.owners) if (o.pinching) o.consumed = true;
    lastDraftMidi = null;
  }

  draft = next;
  if (draft) {
    const len = dist(draft.a, draft.b);
    draft.midi = lengthToMidi(len / diag(), settings.scale);
    if (len > MIN_STRING_PX && draft.midi !== lastDraftMidi) {
      synth.tick(draft.midi);
      lastDraftMidi = draft.midi;
    }
  }
}

function drawHands() {
  for (const st of handState.values()) {
    const pts = st.pts;
    if (!pts) continue;
    ctx.save();
    ctx.strokeStyle = '#22e04a';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    for (const [i, j] of HAND_CONNECTIONS) {
      ctx.moveTo(pts[i].x, pts[i].y);
      ctx.lineTo(pts[j].x, pts[j].y);
    }
    ctx.stroke();
    ctx.fillStyle = '#e8202a';
    for (const p of pts) {
      ctx.beginPath();
      ctx.arc(p.x, p.y, 3.6, 0, Math.PI * 2);
      ctx.fill();
    }
    // highlight thumb + index tips
    ctx.strokeStyle = st.pinching ? '#fff' : 'rgba(255,255,255,0.7)';
    ctx.lineWidth = 1.5;
    for (const k of [4, 8]) {
      ctx.beginPath();
      ctx.arc(pts[k].x, pts[k].y, st.pinching ? 7 : 5.5, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.restore();
  }
}

// ---------------------------------------------------------------------------
// Mouse / touch fallback (works without a camera)
// ---------------------------------------------------------------------------
const pointer = { down: false, start: null, pos: null, prev: null, shift: false };
canvas.addEventListener('pointerdown', (e) => {
  pointer.down = true;
  pointer.shift = e.shiftKey || e.button === 2;
  pointer.start = { x: e.clientX, y: e.clientY };
  pointer.pos = { ...pointer.start };
  canvas.setPointerCapture(e.pointerId);
});
canvas.addEventListener('pointermove', (e) => {
  const p = { x: e.clientX, y: e.clientY };
  // hovering (not dragging) plucks strings
  if (!pointer.down) tryPluck('mouse', pointer.prev, p, performance.now());
  pointer.prev = p;
  pointer.pos = p;
});
canvas.addEventListener('pointerup', () => {
  if (pointer.down && pointer.start && pointer.pos) {
    if (dist(pointer.start, pointer.pos) >= MIN_STRING_PX) addString(pointer.start, pointer.pos);
  }
  pointer.down = false;
  pointer.start = null;
});
canvas.addEventListener('contextmenu', (e) => e.preventDefault());

// ---------------------------------------------------------------------------
// Main loop
// ---------------------------------------------------------------------------
let lastFrame = performance.now();
let fps = 0;
let lastVideoTime = -1;

function frame(now) {
  const dt = Math.min(0.05, (now - lastFrame) / 1000);
  lastFrame = now;
  fps = fps * 0.92 + (1 / Math.max(dt, 1e-3)) * 0.08;

  // hand tracking
  if (tracker && video.readyState >= 2 && video.currentTime !== lastVideoTime) {
    lastVideoTime = video.currentTime;
    const hands = tracker.detect(video, now);
    processHands(hands, now);
  }

  // background
  ctx.globalCompositeOperation = 'source-over';
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, W, H);
  if (settings.showCamera && video.readyState >= 2) {
    const r = coverRect();
    ctx.save();
    if (settings.mirror) { ctx.translate(W, 0); ctx.scale(-1, 1); ctx.drawImage(video, W - r.x - r.w, r.y, r.w, r.h); }
    else ctx.drawImage(video, r.x, r.y, r.w, r.h);
    ctx.restore();
    ctx.fillStyle = 'rgba(0,0,0,0.18)';
    ctx.fillRect(0, 0, W, H);
  } else {
    const g = ctx.createRadialGradient(W / 2, H / 2, 0, W / 2, H / 2, diag() / 1.6);
    g.addColorStop(0, '#0d1018'); g.addColorStop(1, '#000');
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
  }

  // strings
  for (const s of strings) {
    const omega = 22 + (s.midi - 40) * 1.1; // visual vibration rate tracks pitch
    s.phase += omega * dt;
    s.energy *= Math.pow(0.12, dt); // decay
    if (s.energy < 0.003) s.energy = 0;
    const age = (now - s.born) / 250;
    const a = px(s.a), b = px(s.b);
    drawString(a, b, { hue: s.hue, energy: s.energy, pluckT: s.pluckT, phase: s.phase,
      label: midiToName(s.midi + synth.octaveShift), alpha: Math.min(1, age) });
    if (s.energy > 0.25 && Math.random() < s.energy * 0.6) {
      const t = Math.random();
      sparkle({ x: lerp(a.x, b.x, t), y: lerp(a.y, b.y, t) }, s.hue, 1);
    }
  }

  // drafts (hand + mouse)
  const drafts = [];
  if (draft) drafts.push(draft);
  if (pointer.down && pointer.start && pointer.pos && dist(pointer.start, pointer.pos) > 10) {
    drafts.push({ a: pointer.start, b: pointer.pos, midi: lengthToMidi(dist(pointer.start, pointer.pos) / diag(), settings.scale) });
  }
  for (const d of drafts) {
    const ok = dist(d.a, d.b) >= MIN_STRING_PX;
    const shimmer = 0.15 + 0.1 * Math.sin(now / 40);
    drawString(d.a, d.b, { hue: 190, energy: ok ? shimmer : 0, phase: now / 30, draft: ok,
      label: ok ? midiToName(d.midi + synth.octaveShift) : null, sub: ok ? `${Math.round(midiToFreq(d.midi + synth.octaveShift))} Hz` : null, alpha: ok ? 1 : 0.4 });
    sparkle(d.a, 50, 2);
    sparkle(d.b, 50, 2);
    // glitter along the line
    const t = Math.random();
    sparkle({ x: lerp(d.a.x, d.b.x, t), y: lerp(d.a.y, d.b.y, t) }, 190, 1);
  }

  updateParticles();
  drawParticles();
  updateDriveLed(dt);
  if (settings.showSkeleton) drawHands();

  if (statusEl && Math.random() < 0.1) {
    statusEl.textContent = audioStatus || (`${Math.round(fps)} fps · ${strings.length} strings` + (tracker ? '' : ' · mouse mode'));
  }
  requestAnimationFrame(frame);
}

// ---------------------------------------------------------------------------
// UI
// ---------------------------------------------------------------------------
function showUI() {
  $('intro').classList.add('hidden');
  $('toolbar').classList.remove('hidden');
  $('hint').classList.remove('hidden');
}

$('startBtn').addEventListener('click', async () => {
  $('startBtn').textContent = 'Starting…';
  await synth.init().catch(() => {});
  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      video: { width: { ideal: 1280 }, height: { ideal: 720 }, facingMode: 'user' }, audio: false,
    });
    video.srcObject = stream;
    await video.play();
  } catch (err) {
    console.warn('Camera unavailable:', err);
    alert('Could not access the camera. Falling back to mouse mode.\n\n' + err.message);
    showUI();
    return;
  }
  showUI();
  statusEl.textContent = 'loading hand model…';
  try {
    tracker = await createTracker();
  } catch (err) {
    console.error(err);
    statusEl.textContent = 'hand model failed to load — mouse mode';
  }
});

$('mouseBtn').addEventListener('click', async () => {
  await synth.init().catch(() => {});
  settings.showCamera = false;
  $('camChk').checked = false;
  showUI();
});

$('undoBtn').addEventListener('click', () => strings.pop());
$('clearBtn').addEventListener('click', () => { strings.length = 0; });
$('scaleSel').addEventListener('change', (e) => { settings.scale = e.target.value; retuneAll(); });
$('skelChk').addEventListener('change', (e) => { settings.showSkeleton = e.target.checked; });
$('camChk').addEventListener('change', (e) => { settings.showCamera = e.target.checked; });

// Instrument picker: grouped <optgroup>s built from the catalogue
let audioStatus = null;
synth.onStatus = (msg) => { audioStatus = msg; if (msg && statusEl) statusEl.textContent = msg; };
{
  const sel = $('instSel');
  const groups = new Map();
  for (const inst of INSTRUMENTS) {
    if (!groups.has(inst.group)) {
      const og = document.createElement('optgroup');
      og.label = inst.group;
      sel.appendChild(og);
      groups.set(inst.group, og);
    }
    const o = document.createElement('option');
    o.value = inst.id;
    o.textContent = inst.name;
    groups.get(inst.group).appendChild(o);
  }
  let saved = null;
  try { saved = localStorage.getItem('airstrings.instrument'); } catch {}
  if (saved && INSTRUMENTS.some((i) => i.id === saved)) { sel.value = saved; synth.setInstrument(saved); }
  sel.addEventListener('change', async (e) => {
    try { localStorage.setItem('airstrings.instrument', e.target.value); } catch {}
    await synth.setInstrument(e.target.value);
    e.target.blur(); // keep keyboard shortcuts working
  });
}

// Preamp gain + clean volume (remembered between visits)
{
  const gainRng = $('gainRng'), gainOut = $('gainOut'), volRng = $('volRng');
  const fmt = (db) => (db > 0 ? '+' : '') + db + ' dB';
  let g = 0, v = 80;
  try {
    const sg = localStorage.getItem('airstrings.gain'); if (sg !== null) g = +sg;
    const sv = localStorage.getItem('airstrings.volume'); if (sv !== null) v = +sv;
  } catch {}
  gainRng.value = g; gainOut.textContent = fmt(g); volRng.value = v;
  synth.setGainDb(g); synth.setVolume(v / 100);
  gainRng.addEventListener('input', () => {
    const db = +gainRng.value;
    gainOut.textContent = fmt(db);
    synth.setGainDb(db);
    try { localStorage.setItem('airstrings.gain', db); } catch {}
  });
  volRng.addEventListener('input', () => {
    synth.setVolume(+volRng.value / 100);
    try { localStorage.setItem('airstrings.volume', volRng.value); } catch {}
  });
  // double-click a knob to reset it
  gainRng.addEventListener('dblclick', () => { gainRng.value = 0; gainRng.dispatchEvent(new Event('input')); });
  volRng.addEventListener('dblclick', () => { volRng.value = 80; volRng.dispatchEvent(new Event('input')); });
}

// drive light: peak-hold so short crunchy plucks are still visible
const driveLed = $('driveLed');
let driveHold = 0;
function updateDriveLed(dt) {
  const d = synth.driveLevel();
  driveHold = Math.max(d, driveHold - dt * 1.5);
  const cls = driveHold > 2.2 ? 'led tear' : driveHold > 1.2 ? 'led crunch' : driveHold > 0.7 ? 'led warm' : 'led';
  if (driveLed.className !== cls) driveLed.className = cls;
}

window.addEventListener('keydown', (e) => {
  if (e.target.tagName === 'SELECT') return;
  if (e.key === 'z' || e.key === 'Z') strings.pop();
  if (e.key === 'c' || e.key === 'C') strings.length = 0;
  if (e.key === 'm' || e.key === 'M') settings.mirror = !settings.mirror;
  if (e.key === ' ') { e.preventDefault(); strings.forEach((s, i) => setTimeout(() => pluckString(s, 0.5, 0.5), i * 90)); }
});

// expose for debugging / tests
window.__airStrings = { strings, addString, pluckString, settings, processHands, synth };

requestAnimationFrame(frame);
