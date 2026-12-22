// Pure logic for the night version of Spot the Differences (no React), so it is easy to test.
// A scene is { id, title, image_a, image_b, differences: [{ x, y, r, hint_text }] }.
// x, y = centre and r = radius, all in percent of the PICTURE WIDTH for r and of width / height for x / y.

export const SCENE_W = 1120;
export const SCENE_H = 760;
export const ASPECT = SCENE_H / SCENE_W; // height per width
export const MIN_HIT_PX = 22; // every hotspot is at least 44 px across, even for small objects
export const AUTO_HINT_MISSES = 2; // wrong taps in a row before the hint plays by itself

/** Index of the difference under a tap (x, y in percent of the picture; widthPx = drawn width), or -1. */
export function hitTest(scene, xPct, yPct, widthPx = SCENE_W) {
  let best = -1;
  let bestDist = Infinity;
  scene.differences.forEach((d, i) => {
    const dx = ((xPct - d.x) / 100) * widthPx;
    const dy = ((yPct - d.y) / 100) * widthPx * ASPECT;
    const dist = Math.hypot(dx, dy);
    const radius = Math.max((d.r / 100) * widthPx, MIN_HIT_PX);
    if (dist <= radius && dist < bestDist) { best = i; bestDist = dist; }
  });
  return best;
}

export function initScene() {
  return { found: [], misses: 0, totalMisses: 0, attempts: 0, stars: 0, hintIdx: -1, hints: 0, phase: "play", event: null };
}

export function nextUnfound(state, scene) {
  for (let i = 0; i < scene.differences.length; i++) if (!state.found.includes(i)) return i;
  return -1;
}

/** A tap on either picture. Returns the new state; `event` is found | done | already | miss | auto-hint. */
export function tapScene(state, scene, xPct, yPct, widthPx) {
  if (state.phase !== "play") return state;
  const idx = hitTest(scene, xPct, yPct, widthPx);
  const attempts = state.attempts + 1;
  if (idx >= 0 && state.found.includes(idx)) return { ...state, attempts, event: "already" };
  if (idx >= 0) {
    const found = [...state.found, idx];
    const done = found.length === scene.differences.length;
    return { ...state, attempts, found, stars: state.stars + 1, misses: 0, hintIdx: -1, phase: done ? "done" : "play", event: done ? "done" : "found" };
  }
  // A wrong tap: no points lost. Two in a row bring the hint.
  const misses = state.misses + 1;
  const totalMisses = state.totalMisses + 1;
  if (misses >= AUTO_HINT_MISSES) {
    return { ...state, attempts, misses: 0, totalMisses, hintIdx: nextUnfound(state, scene), hints: state.hints + 1, event: "auto-hint" };
  }
  return { ...state, attempts, misses, totalMisses, event: "miss" };
}

/** The Hint button: a pulsing ring on one unfound difference. */
export function hintScene(state, scene) {
  if (state.phase !== "play") return state;
  const next = nextUnfound(state, scene);
  if (next < 0) return state;
  return { ...state, hintIdx: next, hints: state.hints + 1, event: "hint" };
}

/** "Look near the floor": the bubble text for a difference's hint_text. */
export function hintLine(diff) {
  const t = String(diff?.hint_text || "").trim();
  return t ? `Look ${t}` : "Look closely";
}

// 3 stars for no hints and 2 or fewer wrong taps, 2 for one hint or up to 4, otherwise 1.
export function rating(hints, misses) {
  if (hints === 0 && misses <= 2) return 3;
  if (hints <= 1 || misses <= 4) return 2;
  return 1;
}

/** Keep only usable scenes (two pictures, at least one difference). */
export function cleanScenes(list) {
  return (Array.isArray(list) ? list : []).filter((s) => s && s.image_a && s.image_b && Array.isArray(s.differences) && s.differences.length > 0);
}
