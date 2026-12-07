// Thin wrapper around MediaPipe Tasks Vision HandLandmarker.
// Loaded lazily so the rest of the app (mouse mode) works even if the CDN is unreachable.

const MP_VERSION = '0.10.14';
const MP_BASE = `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${MP_VERSION}`;
const MODEL_URL =
  'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task';

export async function createTracker() {
  const { HandLandmarker, FilesetResolver } = await import(`${MP_BASE}/vision_bundle.mjs`);
  const fileset = await FilesetResolver.forVisionTasks(`${MP_BASE}/wasm`);

  const opts = (delegate) => ({
    baseOptions: { modelAssetPath: MODEL_URL, delegate },
    runningMode: 'VIDEO',
    numHands: 2,
    minHandDetectionConfidence: 0.5,
    minHandPresenceConfidence: 0.5,
    minTrackingConfidence: 0.5,
  });

  let landmarker;
  try {
    landmarker = await HandLandmarker.createFromOptions(fileset, opts('GPU'));
  } catch {
    landmarker = await HandLandmarker.createFromOptions(fileset, opts('CPU'));
  }

  let lastTs = 0;
  return {
    /** Returns [{ label, landmarks: [{x,y,z}...21] }] */
    detect(video, now) {
      const ts = Math.max(now, lastTs + 1); // timestamps must strictly increase
      lastTs = ts;
      const res = landmarker.detectForVideo(video, ts);
      const out = [];
      const used = new Set();
      (res.landmarks || []).forEach((lms, i) => {
        let label = res.handedness?.[i]?.[0]?.categoryName || `Hand${i}`;
        if (used.has(label)) label = `${label}-${i}`; // both hands mislabeled the same
        used.add(label);
        out.push({ label, landmarks: lms });
      });
      return out;
    },
  };
}
