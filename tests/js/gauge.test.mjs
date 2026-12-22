// Run: node --test tests/js/gauge.test.mjs   (Node 22; no browser, no camera, no sensors)
// The check drawing (gauge.js): what it draws comes from the space's values; the placement judged from gravity;
// the page's side (the motion asked for in a tap, refused: only the warning stops).
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const staticDir = path.join(repo, 'ar_nodes/static');
const imp = (f) => import(pathToFileURL(path.join(staticDir, f)).href);
const THREE = await import('three');   // three.js is not shipped: the page hands it (a dev dependency here)
const { gaugeRuler, gaugeGrid, gaugeDistance, poseAxes, judgePlacement, gaugeView, offerGauge, GAUGE_DEFAULTS, GAUGE_TEXT, placementKind } = await imp('gauge.js');
const { refOutline } = await imp('outline.js');
const { refCorners, worldFromReference } = await imp('origin-space.js');

const FLOOR = { id: 'small-flat', image: { data: 'x.mind', target: 0 }, width_m: 0.16, aspect: 1, height_m: 0.16, placement: 'floor', in_world: { position: [0, 0.09, 0.08], yaw_deg: 0 }, world_scale: 1 };
const WALL = { id: 'wide-upright', image: { data: 'x.mind', target: 1 }, width_m: 4, aspect: 0.5625, height_m: 2.25, placement: 'wall', in_world: { position: [1, 0.25, -2], yaw_deg: 30 }, world_scale: 8 };
const near = (a, b, eps = 1e-9) => [a].flat().forEach((v, i) => assert.ok(Math.abs(v - [b].flat()[i]) <= eps, `[${a}] is not [${b}]`));
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

test('check: the outline, the ruler and the floor grid come from the row (width, height, in_world, world_scale, placement)', () => {
  for (const ref of [FLOOR, WALL]) {
    const k = ref.world_scale, c = refCorners(ref);
    // the outline: the bars run between the row's corners; the bottom first, then right, top, left
    const g = refOutline(THREE, ref, new THREE.Group());
    assert.equal(g.children.length, 4);
    [[c.bl, c.br], [c.br, c.tr], [c.tr, c.tl], [c.tl, c.bl]].forEach(([a, b], i) => {
      const m = g.children[i];
      near(m.position.toArray(), a.map((v, j) => (v + b[j]) / 2), 1e-6);
      near(m.scale.x, dist(a, b), 1e-6);
    });
    near(dist(c.bl, c.br) * k, ref.width_m); near(dist(c.bl, c.tl) * k, ref.height_m);
    // the ruler: 0.3 m (real) along the bottom edge's line, 2 cm right of the bottom right corner; ticks every 5 cm
    const r = gaugeRuler(ref);
    near(dist(r.start, r.end) * k, GAUGE_DEFAULTS.ruler_m); near(dist(c.br, r.start) * k, GAUGE_DEFAULTS.ruler_gap_m);
    near(dist(c.bl, r.end) * k, ref.width_m + GAUGE_DEFAULTS.ruler_gap_m + GAUGE_DEFAULTS.ruler_m);
    assert.equal(r.ticks.length, 7);
    near(dist(...r.ticks[0]) * k, 0.02); near(dist(...r.ticks[1]) * k, 0.01);
    const r5 = gaugeRuler(ref, { ruler_m: 0.5 });
    near(dist(r5.start, r5.end) * k, 0.5); assert.equal(r5.ticks.length, 11);
    // ticks lie in the reference's plane: towards its top (floor: level; wall: up)
    const t = r.ticks[0];
    if (ref.placement === 'wall') near(t[1][1] - t[0][1], 0.02 / k); else near(t[1][1] - t[0][1], 0);
    // the grid: on World Y = 0 under the reference's point, 2 m (real) wide, 0.25 m cells, turned with the yaw
    const grid = gaugeGrid(ref);
    near(grid.center, [ref.in_world.position[0], 0, ref.in_world.position[2]]);
    near(grid.size * k, 2); assert.equal(grid.divisions, 8); near(grid.yaw_rad, ref.in_world.yaw_deg * Math.PI / 180);
    near(grid.height_m, ref.in_world.position[1] * k);
  }
  // the view draws all three under the root, and again only when the row changes
  const root = new THREE.Group(), v = gaugeView(THREE, { root });
  v.set(FLOOR); const first = v.outline; v.set({ ...FLOOR }); assert.equal(v.outline, first);
  assert.deepEqual(v.group.children.map((o) => o.name), ['ar:gauge-outline', 'ar:gauge-ruler', 'ar:gauge-grid']);
  assert.equal(v.ruler.children.length, 1 + 7);
  v.set({ ...FLOOR, width_m: 0.18 }); assert.notEqual(v.outline, first);
  v.set(null); assert.equal(v.group.children.length, 0);
  v.dispose(); assert.equal(root.children.length, 0);
});

test('check: the distance from the camera to the reference\'s point, from the World pose the finder put (and from the root)', () => {
  for (const [ref, point] of [[FLOOR, [0.02, -0.1, -0.6]], [WALL, [-1.5, 0.9, -6]]]) {
    const world = worldFromReference({ point, right: [0.8, 0, -0.6], up: [0, 1, 0] }, ref);
    near(gaugeDistance(world, ref), Math.hypot(...point), 1e-9);
    near(gaugeDistance(world, ref, [0, 0, -0.1]), dist(point, [0, 0, -0.1]), 1e-9);
    // the same from a three.js root with that pose (what the page has)
    const root = new THREE.Group(); root.position.fromArray(world.position); root.quaternion.fromArray(world.quaternion); root.scale.setScalar(world.scale);
    const axes = poseAxes({ position: root.position.toArray(), quaternion: root.quaternion.toArray(), scale: root.scale.x });
    near(axes.x, world.x, 1e-9); near(axes.y, world.y, 1e-9); near(axes.z, world.z, 1e-9);
    near(gaugeDistance(axes, ref), Math.hypot(...point), 1e-9);
  }
  // a wrong width: the finder puts the World farther by the same ratio, the outline still lies on the picture, the distance shows it
  const seen = { point: [0, 0, -0.5], right: [1, 0, 0], up: [0, 1, 0] };
  const wide = { ...FLOOR, width_m: 0.32 };   // the row says 0.32 m, the print is 0.16 m: the finder's point is twice as far
  const far = worldFromReference({ ...seen, point: seen.point.map((v) => v * 2) }, wide);
  near(gaugeDistance(far, wide), 1.0, 1e-9);
  assert.equal(gaugeDistance(null, FLOOR), null);
});

test('check: the placement judged from gravity (floor and wall rows, the screen\'s angle, between, a moving device)', () => {
  const flat = { right: [1, 0, 0], up: [0, 1, 0] };          // the reference's plane parallel to the screen (face towards the camera)
  // looking down at a reference on the floor: the screen faces up, gravity reads +z
  let j = judgePlacement(flat, [0, 0, 9.8], 0, 'floor');
  near(j.tilt, 0, 1e-9); assert.equal(j.judged, 'level'); assert.equal(j.warn, false);
  assert.equal(judgePlacement(flat, [0, 0, 9.8], 0, 'wall').warn, true);       // the row says wall, it lies
  assert.equal(judgePlacement(flat, [0, 0, -9.8], 0, 'ceiling').warn, false);  // the sign of Z does not matter
  // looking straight at a reference on a wall, the phone upright: gravity reads +y
  j = judgePlacement(flat, [0, 9.8, 0], 0, 'wall'); near(j.tilt, 90, 1e-9); assert.equal(j.judged, 'upright'); assert.equal(j.warn, false);
  assert.equal(judgePlacement(flat, [0, 9.8, 0], 0, 'floor').warn, true);
  // the screen's angle turns gravity into the camera's space: the face along the camera's +y
  const edge = { right: [1, 0, 0], up: [0, 0, -1] };          // face = right x up = [0, 1, 0]
  assert.equal(judgePlacement(edge, [9.8, 0, 0], 90, 'floor').judged, 'level');
  assert.equal(judgePlacement(edge, [9.8, 0, 0], 0, 'floor').judged, 'upright');
  // 45 degrees: between, no warning either way
  const s = 9.8 / Math.SQRT2;
  for (const p of ['floor', 'wall']) { const b = judgePlacement(flat, [0, s, s], 0, p); assert.equal(b.judged, 'between'); assert.equal(b.warn, false); }
  // the edges of the two thresholds are the defaults'
  const tilted = (deg) => [0, 9.8 * Math.sin(deg * Math.PI / 180), 9.8 * Math.cos(deg * Math.PI / 180)];
  assert.equal(judgePlacement(flat, tilted(GAUGE_DEFAULTS.level_max_deg - 1), 0, 'floor').judged, 'level');
  assert.equal(judgePlacement(flat, tilted(GAUGE_DEFAULTS.upright_min_deg + 1), 0, 'floor').judged, 'upright');
  assert.equal(judgePlacement(flat, tilted(40), 0, 'floor', { level_max_deg: 45 }).judged, 'level');
  // a device being moved (|g| far from 9.8), no gravity, no reference: no judgement
  assert.equal(judgePlacement(flat, [0, 0, 20], 0, 'floor'), null);
  assert.equal(judgePlacement(flat, null, 0, 'floor'), null);
  assert.equal(judgePlacement(null, [0, 0, 9.8], 0, 'floor'), null);
  assert.equal(placementKind('wall'), 'upright'); assert.equal(placementKind('floor'), 'level'); assert.equal(placementKind('x'), null);
  assert.ok(GAUGE_TEXT.every((k) => typeof k === 'string'));
});

/** The page's side with fakes: a document, a window with devicemotion, a finder that sees the floor row. */
function page({ permission } = {}) {
  const docOn = {}, winOn = {}, made = [];
  const doc = { createElement: () => { const e = { style: {}, textContent: '', remove() {} }; made.push(e); return e; },
    addEventListener: (t, f) => { docOn[t] = f; }, removeEventListener: (t) => { delete docOn[t]; } };
  const asked = [];
  const env = { addEventListener: (t, f) => { winOn[t] = f; }, removeEventListener: (t) => { delete winOn[t]; },
    screen: { orientation: { angle: 0, addEventListener() {}, removeEventListener() {} } },
    DeviceMotionEvent: permission ? { requestPermission: () => { asked.push(1); return Promise.resolve(permission); } } : function DeviceMotionEvent() {} };
  const root = new THREE.Group(), camera = new THREE.PerspectiveCamera();
  const seen = { point: [0.02, -0.3, -0.4], right: [1, 0, 0], up: [0, 0.6, -0.8] };   // looking down at the floor row, slanted
  const world = worldFromReference({ ...seen, up: [0, 1, 0] }, FLOOR);
  root.position.fromArray(world.position); root.quaternion.fromArray(world.quaternion); root.scale.setScalar(world.scale);
  const finder = { name: 'image', state: 'tracked', ref: FLOOR };
  let t = 0;
  const text = { 'gauge.line': 'D {distance} R {ruler}', 'gauge.warn': 'W {want} {got} {tilt}', 'gauge.level': 'L', 'gauge.upright': 'U', 'gauge.detail': '{distance} {tilt} {judged} {placement} {height} {warn} {motion}' };
  const check = offerGauge({ THREE, root, camera, mount: { ownerDocument: doc, append() {} }, space: () => ({ version: 2, refs: [FLOOR] }),
    finder: () => finder, text, env, now: () => t });
  return { check, docOn, winOn, asked, finder, seen, setT: (v) => { t = v; }, note: made[0] };
}
const settle = () => new Promise((r) => setTimeout(r, 0));

test('check: the page\'s side — the motion asked in a tap (iOS), gravity from listenMotion, refused: only the warning stops', async () => {
  // iOS: nothing asked and nothing listened before the tap; the tap asks with nothing awaited before
  const p = page({ permission: 'granted' });
  assert.equal(p.asked.length, 0); assert.equal(p.winOn.devicemotion, undefined); assert.equal(p.check.state.motion, 'ask');
  p.docOn.click(); assert.equal(p.asked.length, 1); await settle();
  assert.equal(p.check.state.motion, 'granted'); assert.equal(typeof p.winOn.devicemotion, 'function'); assert.equal(p.docOn.click, undefined);
  // the distance and the ruler on the line; gravity of a phone held level -> the floor row: no warning
  p.check.observe({ target: 0, ref: 'small-flat', ...p.seen }); p.winOn.devicemotion({ accelerationIncludingGravity: { x: 0, y: 7.84, z: 5.88 } });
  p.check.update();
  near(p.check.state.distance, Math.hypot(...p.seen.point), 1e-6);
  assert.equal(p.note.textContent, `D ${Math.hypot(...p.seen.point).toFixed(2)} R 0.30`);
  assert.equal(p.check.state.judge.judged, 'level'); assert.equal(p.check.state.judge.warn, false);
  // the same picture said to be on a wall: the warning on the line
  p.finder.ref = { ...FLOOR, placement: 'wall' };
  p.check.update(); assert.equal(p.check.state.judge.warn, true); assert.match(p.note.textContent, / W U L 0$/);
  assert.match(p.check.detail(), /^0\.\d{3} 0\.0 level wall 0\.090 ! granted$/);
  // gravity older than stale_ms: no judgement, the rest stays
  p.setT(GAUGE_DEFAULTS.stale_ms + 1); p.check.update(); assert.equal(p.check.state.judge, null); assert.ok(p.check.state.distance > 0);
  // not tracking: no distance, no judgement, the outline of the first row stays drawn
  p.finder.state = 'lost'; p.check.update(); assert.equal(p.check.state.distance, null); assert.match(p.note.textContent, /^D - R 0\.30$/);
  assert.equal(p.check.view.ref, FLOOR);
  p.check.stop(); assert.equal(p.winOn.devicemotion, undefined);

  // refused: no devicemotion listened, no warning, the drawing and the distance go on
  const q = page({ permission: 'denied' });
  q.docOn.click(); await settle();
  assert.equal(q.check.state.motion, 'denied'); assert.equal(q.winOn.devicemotion, undefined);
  q.check.observe({ target: 0, ...q.seen }); q.check.update();
  assert.equal(q.check.state.judge, null); assert.ok(q.check.state.distance > 0); assert.equal(q.check.view.group.children.length, 3);

  // no asking (Android, PC): listened at once; on a PC no event comes and there is no warning
  const r = page({}); await settle();
  assert.equal(r.check.state.motion, 'granted'); assert.equal(typeof r.winOn.devicemotion, 'function');
  r.check.observe({ target: 0, ...r.seen }); r.check.update(); assert.equal(r.check.state.judge, null); assert.ok(r.check.state.distance > 0);
});
