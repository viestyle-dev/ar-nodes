// gauge.js — drawing to check the references' values (`space`) on a screen with a camera, without a headset:
// the reference's outline, a ruler of real length beside it, the distance to it, a warning when the tilt seen from
// gravity is not the row's `placement`, and a grid on the World's floor. Nothing here changes where the World is put;
// it only draws over it and says numbers.
//
// What each one checks (README.md, "Gauge"):
//   outline   width x height of the row over the picture found: the tracking and the row's `aspect`/`height_m`.
//             It alone cannot check the width: a wrong width moves the World nearer or farther by the same ratio and
//             the outline still lies on the picture (one camera does not know sizes).
//   ruler     a bar of `ruler_m` metres (real), in the reference's plane, beside its bottom edge: compare with a real
//             ruler held there. Wrong `width_m` -> the bar is longer or shorter than the real ruler by the same ratio.
//   distance  metres from the camera to the reference's point: compare with a tape measure. Same ratio as the width.
//   placement level (floor, ceiling) or upright (wall), from gravity and the reference seen; a warning when it is not
//             what the row says.
//   floor     a grid on the World's floor (World Y = 0): it lies on the real floor when `in_world.position[1]`
//             (the height of the reference's point) is right.
//
// Three parts:
//   pure numbers   gaugeRuler, gaugeGrid, poseAxes, gaugeDistance, judgePlacement (no DOM, no three.js)
//   (refOutline, barMesh: outline.js, shared with the headset's guide in origin-xr.js)
//   gaugeView      the three.js group under the root (outline, ruler, floor grid)
//   offerGauge     the page's side: the view, gravity (motion.js's motionSource, shared with the recording), the line on the top bar and the
//                  line of the page's detail. iOS asks for the motion sensors inside a tap; refused, only the
//                  placement warning stops.
// Words: keys only (GAUGE_TEXT); the page hands its table `text`.

import { refCorners, spaceRefs, fromWorld } from './origin-space.js';
import { barMesh, refOutline } from './outline.js';
import { motionSource, cameraUp } from './motion.js';
import { wordsOf } from './origin-image.js';

/** The one place of the check's numbers (metres, degrees, m/s^2, ms). The page may give others (offerGauge's `options`). */
export const GAUGE_DEFAULTS = Object.freeze({
  ruler_m: 0.3,          // the ruler's real length
  ruler_gap_m: 0.02,     // from the reference's bottom right corner to the ruler's start
  tick_m: 0.05,          // a tick every 5 cm (every second one longer)
  grid_m: 2,             // the floor grid's side
  grid_step_m: 0.25,     // its cell
  level_max_deg: 30,     // the reference's face within this of up: it lies (floor, ceiling)
  upright_min_deg: 60,   // at least this from up: it stands (wall). Between the two: no judgement, no warning
  gravity_min: 6,        // |accelerationIncludingGravity| outside min..max (the device is being moved): not used
  gravity_max: 14,
  smooth: 0.2,           // gravity's low-pass (the part of the new value each event)
  stale_ms: 1000,        // an observation or a gravity older than this: no judgement
});

const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const len = (a) => Math.hypot(a[0], a[1], a[2]);
const unit = (a) => { const n = a ? len(a) : 0; return n > 1e-12 ? a.map((c) => c / n) : null; };
const at = (p, d, s) => [p[0] + d[0] * s, p[1] + d[1] * s, p[2] + d[2] * s];
const finite3 = (v) => Array.isArray(v) && v.length === 3 && v.every(Number.isFinite);

/** The reference's frame in the World: bottom corners, its right (level) and the way its top lies, the World scale. */
function frameOf(ref) {
  const c = refCorners(ref);
  if (!c) return null;
  return { c, right: unit(sub(c.br, c.bl)), top: unit(sub(c.tl, c.bl)), k: ref.world_scale };
}

/**
 * The ruler beside the reference, in the World (World units): it starts `ruler_gap_m` right of the bottom right corner
 * and runs `ruler_m` metres (real) further along the bottom edge's line, in the reference's plane. Ticks every `tick_m`
 * towards the reference's top (every second one twice as long). -> { start, end, ticks: [[from, to]], length_m } or null.
 */
export function gaugeRuler(ref, options = {}) {
  const o = { ...GAUGE_DEFAULTS, ...options }, f = frameOf(ref);
  if (!f || !(o.ruler_m > 0)) return null;
  const start = at(f.c.br, f.right, o.ruler_gap_m / f.k), end = at(start, f.right, o.ruler_m / f.k);
  const n = Math.round(o.ruler_m / o.tick_m), ticks = [];
  for (let i = 0; i <= n; i++) {
    const p = at(start, f.right, Math.min(i * o.tick_m, o.ruler_m) / f.k);
    ticks.push([p, at(p, f.top, (i % 2 ? 0.01 : 0.02) / f.k)]);
  }
  return { start, end, ticks, length_m: o.ruler_m };
}

/** The floor grid: on World Y = 0, under the reference's point, turned with its level right. World units. */
export function gaugeGrid(ref, options = {}) {
  const o = { ...GAUGE_DEFAULTS, ...options }, f = frameOf(ref);
  if (!f) return null;
  const p = ref.in_world.position;
  return { center: [p[0], 0, p[2]], size: o.grid_m / f.k, divisions: Math.max(1, Math.round(o.grid_m / o.grid_step_m)),
    yaw_rad: ref.in_world.yaw_deg * Math.PI / 180, height_m: p[1] * f.k };
}

/** A root's pose { position, quaternion (x,y,z,w), scale } as worldFromReference gives the World: + its unit axes x, y, z. */
export function poseAxes({ position, quaternion: [x, y, z, w], scale }) {
  return { position, scale,
    x: [1 - 2 * (y * y + z * z), 2 * (x * y + z * w), 2 * (x * z - y * w)],
    y: [2 * (x * y - z * w), 1 - 2 * (x * x + z * z), 2 * (y * z + x * w)],
    z: [2 * (x * z + y * w), 2 * (y * z - x * w), 1 - 2 * (x * x + y * y)] };
}

/** Metres from the eye (in the finder's space; the image finder's camera is at [0,0,0]) to the reference's point. */
export function gaugeDistance(world, ref, eye = [0, 0, 0]) {
  const p = ref?.in_world?.position;
  if (!world || !finite3(p) || !finite3(eye)) return null;
  const d = len(sub(fromWorld(world, p), eye));
  return Number.isFinite(d) ? d : null;
}

/** 'upright' for a row on a wall, 'level' for one on the floor or the ceiling, else null. */
export const placementKind = (placement) => (placement === 'wall' ? 'upright' : placement === 'floor' || placement === 'ceiling' ? 'level' : null);

/**
 * The placement seen from gravity.
 *   seen:    { right, up } the reference's own right and up in the camera's space (an observation of the image finder)
 *   gravity: [x, y, z] accelerationIncludingGravity in the device frame (points up at rest; record.js RECORD_AXES)
 *   angle:   screen.orientation.angle (degrees); the camera's space is the device frame turned about Z by it
 * -> { tilt (degrees between the reference's face and up, folded to 0..90), judged: 'level' | 'upright' | 'between',
 *      expected, warn } or null (no usable gravity or reference). The sign of Z does not matter (the tilt is folded).
 */
export function judgePlacement(seen, gravity, angle, placement, options = {}) {
  const o = { ...GAUGE_DEFAULTS, ...options };
  const up = cameraUp(gravity, angle, { min: o.gravity_min, max: o.gravity_max });   // the one formula (motion.js)
  if (!up || !finite3(seen?.right) || !finite3(seen?.up)) return null;
  const face = unit(cross(seen.right, seen.up));
  if (!face) return null;
  const tilt = Math.acos(Math.min(1, Math.abs(dot(face, up)))) * 180 / Math.PI;
  const judged = tilt <= o.level_max_deg ? 'level' : tilt >= o.upright_min_deg ? 'upright' : 'between';
  const expected = placementKind(placement);
  return { tilt, judged, expected, warn: !!expected && judged !== 'between' && judged !== expected };
}

/**
 * The drawing under the root (World units): outline, ruler, floor grid. set(ref, options) draws them for a row (again
 * only when the row or the options changed); clear(); dispose(). -> { group, set, clear, dispose, ref }
 */
export function gaugeView(THREE, { root, options = {} }) {
  const group = new THREE.Group(); group.name = 'ar:gauge'; root.add(group);
  const box = new THREE.BoxGeometry(1, 1, 1);
  const api = { group, ref: null, set, clear, dispose, outline: null, ruler: null, grid: null };
  let key = '';
  function clear() {
    group.traverse((o) => { if (o !== group) { o.material?.dispose?.(); if (o.geometry !== box) o.geometry?.dispose?.(); } });
    group.clear(); api.ref = null; api.outline = api.ruler = api.grid = null; key = '';
  }
  function set(ref, more = {}) {
    const o = { ...GAUGE_DEFAULTS, ...options, ...more }, k2 = JSON.stringify([ref, o]);
    if (k2 === key) return api;
    clear();
    if (!refCorners(ref)) return api;
    key = k2; api.ref = ref;
    api.outline = refOutline(THREE, ref, new THREE.Group(), { box }); api.outline.name = 'ar:gauge-outline';
    const r = gaugeRuler(ref, o), k = ref.world_scale;
    api.ruler = new THREE.Group(); api.ruler.name = 'ar:gauge-ruler';
    const yellow = () => new THREE.MeshBasicMaterial({ color: 0xffd23f });
    api.ruler.add(barMesh(THREE, r.start, r.end, 0.004, yellow(), box, k));
    for (const [a, b] of r.ticks) api.ruler.add(barMesh(THREE, a, b, 0.002, yellow(), box, k));
    const g = gaugeGrid(ref, o);
    api.grid = new THREE.GridHelper(g.size, g.divisions, 0x5fe39a, 0x3a8f63); api.grid.name = 'ar:gauge-grid';
    api.grid.position.fromArray(g.center); api.grid.rotation.y = g.yaw_rad;
    group.add(api.outline, api.ruler, api.grid);
    return api;
  }
  function dispose() { clear(); box.dispose(); root.remove(group); }
  return api;
}

/** Every key this file shows (the page's table should have them all). */
export const GAUGE_TEXT = Object.freeze(['gauge.line', 'gauge.warn', 'gauge.level', 'gauge.upright', 'gauge.detail']);

/**
 * The page's side. THREE, root, camera: the page's; mount: where the line goes (the top bar); space(): the page's
 * space; finder(): the origin's finder now (distance and placement only while the image finder sees a reference);
 * text: the page's words (GAUGE_TEXT); options: other numbers than GAUGE_DEFAULTS (e.g. { ruler_m: 0.5 }).
 * Gravity: the samples of motion.js's motionSource into a small sink. Where the motion sensors need asking (iOS), they are asked
 * at the visitor's first tap on the page (`click`, nothing awaited before); elsewhere at once.
 * -> { view, observe(o) (for Origin.onObserve), update(now), detail(), state: { distance, judge, motion } }
 */
export function offerGauge({ THREE, root, camera, mount, space, finder, text, options = {}, env = globalThis, now = () => performance.now() }) {
  const o = { ...GAUGE_DEFAULTS, ...options }, say = wordsOf(text), doc = mount.ownerDocument;
  const note = doc.createElement('span'); note.id = 'gauge-note'; mount.append(note);
  const view = gaugeView(THREE, { root, options: o });
  const state = { distance: null, judge: null, motion: '', seen: null, seenAt: -Infinity, gravity: null, gravityAt: -Infinity, angle: 0 };
  const sink = {   // the samples and the screen's angle
    motion(s) {
      const v = s?.gravity;
      if (!v || !v.every(Number.isFinite)) return;
      state.gravity = state.gravity ? state.gravity.map((c, i) => c + o.smooth * (v[i] - c)) : v;
      state.gravityAt = now();
    },
    screen(angle) { state.angle = angle; },
  };
  const source = motionSource(env);
  let detach = null;
  const listen = (m) => { state.motion = m; if (m === 'granted' && !detach) detach = source.on(sink); return m; };
  if (source.state === 'ask') {
    state.motion = 'ask';
    const onTap = () => { doc.removeEventListener('click', onTap); source.ask().then(listen); };
    doc.addEventListener('click', onTap);
  } else source.ask().then(listen);

  const imageOn = () => finder()?.name === 'image' && finder()?.state === 'tracked';
  const api = { view, state, source, observe, update, detail, note, stop };
  function observe(obs) { if (obs && !obs.lost) { state.seen = obs; state.seenAt = now(); } }
  function update(t = now()) {
    const refs = spaceRefs(space()), ref = (imageOn() && finder().ref) || refs[0] || null;
    view.set(ref);
    state.distance = null; state.judge = null;
    if (ref && imageOn()) {
      root.updateMatrixWorld?.(true);
      const world = poseAxes({ position: root.position.toArray(), quaternion: root.quaternion.toArray(), scale: root.scale.x });
      state.distance = gaugeDistance(world, ref, camera.position.toArray());
      if (t - state.seenAt <= o.stale_ms && t - state.gravityAt <= o.stale_ms) state.judge = judgePlacement(state.seen, state.gravity, state.angle, ref.placement, o);
    }
    const j = state.judge;
    note.textContent = ref ? say('gauge.line', { distance: state.distance == null ? '-' : state.distance.toFixed(2), ruler: o.ruler_m.toFixed(2) }) +
      (j?.warn ? ' ' + say('gauge.warn', { want: say(`gauge.${j.expected}`), got: say(`gauge.${j.judged}`), tilt: j.tilt.toFixed(0) }) : '') : '';
    note.style.color = j?.warn ? '#ff7a7a' : '';
    return api;
  }
  function detail() {
    const j = state.judge, ref = view.ref;
    return say('gauge.detail', { distance: state.distance == null ? '-' : state.distance.toFixed(3), ruler: o.ruler_m, tilt: j ? j.tilt.toFixed(1) : '-',
      judged: j?.judged ?? '-', placement: ref?.placement ?? '-', height: ref ? (ref.in_world.position[1] * ref.world_scale).toFixed(3) : '-',
      warn: j?.warn ? '!' : '-', motion: state.motion || '-' });
  }
  function stop() { detach?.(); detach = null; view.dispose(); note.remove(); }
  return api;
}
