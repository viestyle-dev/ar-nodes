// Run: node --test tests/js/origin.test.mjs   (Node 22; no browser, no engine)
// The World from two points and the references' rows (README.md, "Coordinates"), and the WebXR finder against made-up XR objects.
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../..');
const staticDir = path.join(root, 'ar_nodes/static');
const imp = (p) => import(pathToFileURL(p).href);
const { originFromTwoPoints, referenceFromTwoPoints, likelySwapped } = await imp(path.join(staticDir, 'origin-math.js'));
const { spaceRefs, refByWidth, refByTarget, imageData, cameraVfovDeg, refCorners, refHeight, worldFromReference, toWorld, fromWorld } = await imp(path.join(staticDir, 'origin-space.js'));
const { xrSupport, sessionInit, xrTwoPointFinder, spaceKeeper, XR_FINDER } = await imp(path.join(staticDir, 'origin-xr.js'));
const { Origin, registerFinder } = await imp(path.join(staticDir, 'origin.js'));
const THREE = await import('three');   // three.js is not shipped: the page hands it (a dev dependency here)

const S = 0.16;
// a space of one row: a flat square of 0.16 m whose point (the middle of its bottom edge) is at World (0, 0, 0.08),
// so the World's origin is the square's centre — the World of before `space` (the centre was written into the formulas)
const FLAT = { id: 'small-flat', image: { data: 'x.mind', target: 0 }, width_m: S, aspect: 1, height_m: S, placement: 'floor', in_world: { position: [0, 0, 0.08], yaw_deg: 0 }, world_scale: 1 };
const WIDE = { id: 'wide-upright', image: { data: 'x.mind', target: 1 }, width_m: 4, aspect: 0.5625, height_m: 2.25, placement: 'wall', in_world: { position: [0, 0, 0], yaw_deg: 0 }, world_scale: 8 };
const SPACE = { version: 2, refs: [FLAT], camera_vfov_deg: 60 };
const SPACE2 = { version: 2, refs: [FLAT, WIDE], camera_vfov_deg: 60 };
const bottom = (ref) => { const c = refCorners(ref); return { a: c.bl, b: c.br }; }; // A bottom-left, B bottom-right, in the World
const near = (a, b, eps = 1e-6) => { assert.equal(a.length, b.length); a.forEach((v, i) => assert.ok(Math.abs(v - b[i]) <= eps, `${a} vs ${b}`)); };
// a World somewhere in a Y-up room, turned by yaw about +Y: where three.js puts a point of it
const placed = (position, yaw, scale = 1) => {
  const o = new THREE.Object3D();
  o.position.fromArray(position); o.quaternion.setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw); o.scale.setScalar(scale); o.updateMatrixWorld(true);
  return { o, at: (p) => o.localToWorld(new THREE.Vector3(...p)).toArray() };
};
// The formula of before `space` (81d40fe, origin-math.js originFromTwoPoints): the centre of a flat square of
// edge `size` from its bottom corners. Kept here only to show that today's space gives the same World.
const before = (a, b, size) => {
  const dx = b[0] - a[0], dz = b[2] - a[2], level = Math.hypot(dx, dz);
  const x = [dx / level, 0, dz / level], z = [-x[2], 0, x[0]], h = size / 2;
  const mid = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2];
  const yaw = Math.atan2(-x[2], x[0]);
  return { position: [mid[0] - z[0] * h, mid[1], mid[2] - z[2] * h], quaternion: [0, Math.sin(yaw / 2), 0, Math.cos(yaw / 2)] };
};

test('the agreed axes: A and B on the bottom edge give +X to the right, +Y up, +Z towards the bottom edge, right-handed', () => {
  const { a, b } = bottom(FLAT);
  near(a, [-0.08, 0, 0.08]); near(b, [0.08, 0, 0.08]); // the bottom edge is on the +Z side of the World's origin
  const c = refCorners(FLAT); near(c.tl, [-0.08, 0, -0.08]); near(c.tr, [0.08, 0, -0.08]);
  const o = originFromTwoPoints(a, b, SPACE);
  near(o.position, [0, 0, 0]); near(o.quaternion, [0, 0, 0, 1]); assert.equal(o.scale, 1); assert.equal(o.ref, FLAT);
  near(o.x, [1, 0, 0]); near(o.y, [0, 1, 0]); near(o.z, [0, 0, 1]);
  near(new THREE.Vector3(...o.x).cross(new THREE.Vector3(...o.y)).toArray(), o.z); // X x Y = Z
  near([o.edge, o.edgeError, o.rise], [S, 0, 0]); near(o.point, [0, 0, 0.08]);
  // the reference's point is at its row's place in the World; the reader stands further out on the same side
  near(toWorld(o, o.point), FLAT.in_world.position); assert.ok(!likelySwapped(o, [0, 1.6, 0.6]));
});

test("today's space (one flat row, its point at World (0, 0, 0.08)): the World is the one of before, anywhere in the room", () => {
  for (const [position, yaw] of [[[1.2, 0.72, -0.4], 0.7], [[-0.3, 0, 2], -2.4], [[0, 0.02, 0], Math.PI], [[5, 1, 5], Math.PI / 2]]) {
    const m = placed(position, yaw);
    const { a, b } = bottom(FLAT);
    const o = originFromTwoPoints(m.at(a), m.at(b), SPACE);
    near(o.position, position);
    const q = new THREE.Quaternion(...o.quaternion);
    assert.ok(Math.abs(q.dot(m.o.quaternion)) > 1 - 1e-9, 'the same turn');
    const old = before(m.at(a), m.at(b), S);
    near(o.position, old.position, 1e-12); assert.ok(Math.abs(q.dot(new THREE.Quaternion(...old.quaternion))) > 1 - 1e-12, 'the World of before');
    // what the finder does with it: the root gets position, quaternion and scale; a thing at P is then drawn at root * P
    const rootObj = new THREE.Object3D();
    rootObj.position.fromArray(o.position); rootObj.quaternion.fromArray(o.quaternion); rootObj.scale.setScalar(o.scale); rootObj.updateMatrixWorld(true);
    for (const p of [[0.5, 0, 0], [0, 0, 0.5], [0.7, 0, 0.7], [-0.5, 0.3, 0]]) {
      near(rootObj.localToWorld(new THREE.Vector3(...p)).toArray(), m.at(p), 1e-6);
      near(fromWorld(o, p), m.at(p), 1e-6);
      near(toWorld(o, m.at(p)), p, 1e-6);
    }
  }
  // points taken by hand (one higher, a little too far apart): still the World of before
  const a = [-0.08, 0.70, 0.08], b = [0.085, 0.72, 0.08], o = originFromTwoPoints(a, b, SPACE), old = before(a, b, S);
  near(o.position, old.position, 1e-12); near(o.quaternion, old.quaternion, 1e-12);
});

test('two rows: the length between the points chooses the row, and the row gives the place, the turn and the scale', () => {
  assert.equal(refByWidth(SPACE2, 0.17), FLAT); assert.equal(refByWidth(SPACE2, 3.2), WIDE);
  assert.equal(refByWidth({ version: 2, refs: [] }, 1), null); assert.equal(refByWidth(SPACE2, NaN), null);
  // a World of scale 8 somewhere: the wide upright picture's bottom corners are 4 m apart in the room
  const m = placed([2, 0.9, -6], 0.3, 8), { a, b } = bottom(WIDE);
  near(a, [-0.25, 0, 0]); near(refCorners(WIDE).tr, [0.25, 2.25 / 8, 0]);       // upright: its top is above its bottom edge
  const o = originFromTwoPoints(m.at(a), m.at(b), SPACE2);
  assert.equal(o.ref, WIDE); assert.equal(o.scale, 8); near([o.edge], [4]); near(o.position, [2, 0.9, -6]);
  for (const p of [[0.25, 0.1, 0], [0, 0, 1], [-1, 0.5, 2]]) { near(fromWorld(o, p), m.at(p)); near(toWorld(o, m.at(p)), p); }
  // the small flat one in the same space: 0.165 m apart chooses it, with its own place (the centre) and scale 1
  const f = originFromTwoPoints([1, 0.7, 0], [1.165, 0.7, 0], SPACE2);
  assert.equal(f.ref, FLAT); assert.equal(f.scale, 1); near(f.position, [1.0825, 0.7, -0.08]);
  // in_world.yaw_deg: the reference's right is World +X turned anticlockwise (seen from above) about +Y: 90 -> World -Z
  const turned = { ...FLAT, in_world: { position: [1, 0, 2], yaw_deg: 90 } };
  const t = originFromTwoPoints([0, 0, 0], [S, 0, 0], { version: 2, refs: [turned] });
  near(toWorld(t, [S / 2, 0, 0]), [1, 0, 2]);                                   // the point is at its place
  near(toWorld(t, [S / 2 + 1, 0, 0]), [1, 0, 1]); near(toWorld(t, [S / 2, 1, 0]), [1, 1, 2]);
  near(refCorners(turned).br, [1, 0, 2 - S / 2]);
});

test('reading a space: only version 2 and usable rows; the data, the picture number, the field of view', () => {
  assert.deepEqual(spaceRefs(SPACE2), [FLAT, WIDE]);
  for (const s of [null, {}, { version: 1, refs: [FLAT] }, { version: 2 }, { version: 2, refs: [{ ...FLAT, width_m: 0 }, { ...FLAT, placement: 'table' }, { ...FLAT, world_scale: '1' }, { ...FLAT, in_world: { position: [0, 0], yaw_deg: 0 } }] }]) assert.deepEqual(spaceRefs(s), []);
  assert.equal(imageData(SPACE2), 'x.mind'); assert.equal(imageData({ version: 2, refs: [{ ...FLAT, image: undefined }] }), '');
  assert.equal(refByTarget(SPACE2, 'x.mind', 1), WIDE); assert.equal(refByTarget(SPACE2, 'x.mind', 0), FLAT);
  assert.equal(refByTarget(SPACE2, 'x.mind', 2), null); assert.equal(refByTarget(SPACE2, 'other.mind', 0), null);
  assert.equal(refHeight(WIDE), 2.25); assert.equal(refHeight({ width_m: 2, aspect: 0.5 }), 1); assert.equal(refHeight({ width_m: 2 }), 2);
  // the device's own value first, the space's as the default
  assert.equal(cameraVfovDeg(SPACE, 47), 47); assert.equal(cameraVfovDeg(SPACE), 60); assert.equal(cameraVfovDeg(SPACE, NaN), 60);
  assert.equal(cameraVfovDeg({ version: 2, refs: [] }), null); assert.equal(cameraVfovDeg(null, undefined), null);
  assert.equal(cameraVfovDeg(SPACE, 200), 60); assert.equal(cameraVfovDeg(SPACE, "66"), 60); assert.equal(cameraVfovDeg({ ...SPACE, camera_vfov_deg: 0 }), null);
  assert.equal(worldFromReference({ point: [0, 0, 0], right: [0, 1, 0], up: [0, 1, 0] }, FLAT), null); // the right has no level part
});

test('A and B taken the other way round: the World is turned half a turn about the middle of AB, its origin lands one edge away; only a hint says so', () => {
  const m = placed([1, 0.7, -2], 0.4);
  const { a, b } = bottom(FLAT);
  const right = originFromTwoPoints(m.at(a), m.at(b), SPACE);
  const wrong = originFromTwoPoints(m.at(b), m.at(a), SPACE);
  near(toWorld(right, wrong.position), [0, 0, S]);             // outside the bottom edge
  near(wrong.x, right.x.map((v) => -v)); near(wrong.z, right.z.map((v) => -v)); near(wrong.y, right.y);
  near(toWorld(right, fromWorld(wrong, [0.5, 0, 0])), [-0.5, 0, S]); // P1 would be about 1 m off
  const reader = m.at([0.1, 1.5, 0.5]);                        // standing on the reading side
  assert.equal(likelySwapped(right, reader), false);
  assert.equal(likelySwapped(wrong, reader), true);
});

test('points taken by hand: a height difference is reported and not turned into a tilt, a wrong length is reported, too close gives nothing', () => {
  const o = originFromTwoPoints([-0.08, 0.70, 0.08], [0.085, 0.72, 0.08], SPACE);
  near(o.y, [0, 1, 0]); assert.equal(o.x[1], 0);
  near([o.rise], [0.02]); near([o.position[1]], [0.71]);      // the height is the mean of the two
  assert.ok(Math.abs(o.edgeError - (Math.hypot(0.165, 0.02) - S)) < 1e-9);
  assert.equal(originFromTwoPoints([0, 0, 0], [0.01, 0, 0], SPACE), null);
  assert.equal(originFromTwoPoints([0, 0, 0], [0, 0.3, 0], SPACE), null); // one above the other: no direction
  assert.equal(referenceFromTwoPoints([0, 0, 0], [0, 0.3, 0]), null);
  assert.equal(originFromTwoPoints([0, 0, 0], [0.16, 0, 0], { version: 2, refs: [] }), null); // no reference to choose
});

// ---- made-up WebXR objects ----
const rigid = (p, q = [0, 0, 0, 1]) => {
  const m = new THREE.Matrix4().compose(new THREE.Vector3(...p), new THREE.Quaternion(...q), new THREE.Vector3(1, 1, 1));
  return { transform: { position: { x: p[0], y: p[1], z: p[2], w: 1 }, orientation: { x: q[0], y: q[1], z: q[2], w: q[3] }, matrix: m.elements } };
};
function fakeXr({ anchors = true, features = ['local-floor', 'anchors'] } = {}) {
  const listeners = new Map();
  const world = { asked: null, ended: 0, anchors: [], poses: new Map(), head: [0, 1.6, 0], lost: new Set() };
  const hand = { targetRayMode: 'tracked-pointer', targetRaySpace: { name: 'ray' } };
  const session = {
    enabledFeatures: features, inputSources: [hand],
    addEventListener: (t, f) => { listeners.set(t, [...(listeners.get(t) ?? []), f]); },
    removeEventListener: (t, f) => { listeners.set(t, (listeners.get(t) ?? []).filter((g) => g !== f)); },
    end: async () => { world.ended++; },
  };
  const frame = () => {
    const f = {
      getPose: (space) => (space.anchor ? (world.lost.has(space.anchor) ? null : rigid(space.anchor.p, space.anchor.q)) : world.poses.get(space) ?? null),
      getViewerPose: () => rigid(world.head),
      trackedAnchors: new Set(world.anchors.filter((a) => !a.deleted)),
    };
    if (anchors) f.createAnchor = async (t, space) => {
      const a = { p: [t.p[0], t.p[1], t.p[2]], q: t.q, space, deleted: false, delete() { this.deleted = true; } };
      a.anchorSpace = { anchor: a };
      world.anchors.push(a);
      return a;
    };
    return f;
  };
  const fire = (type, at) => { if (at) world.poses.set(hand.targetRaySpace, rigid(at)); for (const f of listeners.get(type) ?? []) f({ frame: frame(), inputSource: hand }); };
  const xr = { isSessionSupported: async (m) => m === 'immersive-ar', requestSession: async (mode, init) => { world.asked = { mode, init }; return session; } };
  return { xr, session, world, frame, fire, hand, listeners };
}
const fakeRoot = () => { const o = new THREE.Object3D(); return o; };
const settle = () => new Promise((r) => setTimeout(r, 0));
// a finder joined to the keeper of a tracked space the way Origin joins them, in the one shape these tests drive:
// start(root), update(root, frame) -> tracked, stop(); the keeper is `hold`
const xrJoined = (opt) => {
  const hold = spaceKeeper(opt), f = xrTwoPointFinder({ ...opt, observe: (o) => hold.observe(o) });
  const start = f.start.bind(f), update = f.update.bind(f), stop = f.stop.bind(f);
  return Object.assign(f, { hold, start(root) { hold.start(root); return start(); }, update(root, frame) { update(frame); return hold.update(root, frame).state === "tracked"; }, stop() { hold.stop(); stop(); } });
};

test('xrSupport: no on a page that is not secure, without navigator.xr, or without immersive-ar; yes otherwise', async () => {
  assert.equal((await xrSupport({ isSecureContext: false, navigator: { xr: fakeXr().xr } })).ok, false);
  assert.match((await xrSupport({ isSecureContext: true, navigator: {} })).reason, /navigator\.xr/);
  assert.equal((await xrSupport({ isSecureContext: true, navigator: { xr: { isSessionSupported: async () => false } } })).ok, false);
  assert.equal((await xrSupport({ isSecureContext: true, navigator: { xr: { isSessionSupported: async () => { throw new Error('x'); } } } })).ok, false);
  assert.deepEqual(await xrSupport({ isSecureContext: true, navigator: { xr: fakeXr().xr } }), { ok: true, reason: '' });
});

test('the session is asked for local-floor and anchors; hit-test is only optional', () => {
  assert.deepEqual(sessionInit(), { requiredFeatures: ['local-floor'], optionalFeatures: ['anchors', 'hit-test', 'hand-tracking'] });
  assert.deepEqual(sessionInit({ anchors: 'required' }), { requiredFeatures: ['local-floor', 'anchors'], optionalFeatures: ['hit-test', 'hand-tracking'] });
});

test('the finder: two corners taken with the tip put the root at the marker, an anchor keeps it, taking again deletes the anchor', async () => {
  const x = fakeXr(); let t = 0;
  registerFinder(XR_FINDER, xrTwoPointFinder, { keeper: spaceKeeper });
  const root = fakeRoot(), origin = new Origin(root), space = { name: 'local-floor' };
  const m = placed([0.4, 0.7, -1], 0.9); const { a, b } = bottom(FLAT);
  x.world.head = m.at([0, 0.9, 0.6]);
  const finder = await origin.use(XR_FINDER, { xr: x.xr, bind: async (s) => { assert.equal(s, x.session); return space; }, space: () => SPACE, makeTransform: (p, q) => ({ p, q }), now: () => t });
  assert.deepEqual(x.world.asked, { mode: 'immersive-ar', init: sessionInit() });
  assert.equal(finder.state, 'point-a');
  assert.equal(origin.update(x.frame()), false);               // no origin yet

  x.fire('select', m.at(a)); assert.equal(finder.state, 'point-b');
  x.fire('select', m.at(b)); assert.equal(finder.state, 'kept');
  near(root.position.toArray(), [0.4, 0.7, -1]); assert.equal(finder.swapped, false); assert.equal(finder.origin.ref, FLAT); near(root.scale.toArray(), [1, 1, 1]);
  assert.equal(origin.update(x.frame()), true); await settle(); // the anchor is made in this frame
  assert.equal(x.world.anchors.length, 1); assert.equal(origin.keeper.anchor, x.world.anchors[0]);
  near(x.world.anchors[0].p, m.at([0, 0, 0.08])); assert.equal(x.world.anchors[0].space, space); // at the reference's point
  assert.match(finder.status(origin.keeper), /^kept anchor edge 16\.0cm bottom 70\.0cm ref small-flat$/);

  // the device moves the anchor as it learns the room: the root follows
  x.world.anchors[0].p = x.world.anchors[0].p.map((v, i) => v + [0.02, 0.01, -0.03][i]);
  assert.equal(origin.update(x.frame()), true); near(root.position.toArray(), [0.42, 0.71, -1.03]);
  // the anchor is lost for a while: not tracked, the root stays
  x.world.lost.add(x.world.anchors[0]);
  assert.equal(origin.update(x.frame()), false); near(root.position.toArray(), [0.42, 0.71, -1.03]); assert.equal(origin.tracked, false);
  x.world.lost.clear();
  x.fire('select', [9, 9, 9]); assert.equal(finder.state, 'kept'); // a pull of the trigger changes nothing now

  // a short squeeze does nothing, one held for a second takes the points again
  x.fire('squeezestart'); t = 0.4; x.fire('squeezeend'); assert.equal(finder.state, 'kept');
  x.fire('squeezestart'); t = 1.6; x.fire('squeezeend');
  assert.equal(finder.state, 'point-a'); assert.equal(x.world.anchors[0].deleted, true);
  // the other way round this time: the hint says so
  x.fire('select', m.at(b)); x.fire('select', m.at(a)); assert.equal(finder.swapped, true);
  origin.update(x.frame());                                    // asks for the second anchor …
  finder.retake(); await settle();                             // … and the points are taken again before it comes
  assert.equal(x.world.anchors.length, 2); assert.equal(x.world.anchors[1].deleted, true); assert.equal(origin.keeper.anchor, null);

  x.fire('select', m.at(a)); x.fire('select', m.at(b)); origin.update(x.frame()); await settle();
  assert.equal(x.world.anchors.filter((n) => !n.deleted).length, 1);
  // back to the fixed origin: the session is ended, the anchor deleted, the root shown at the fixed pose
  await origin.use('fixed'); await settle();
  assert.equal(x.world.ended, 1); assert.ok(x.world.anchors.every((n) => n.deleted));
  near(root.position.toArray(), [0, 0, 0]);
  assert.equal((x.listeners.get('select') ?? []).length, 0);
});

test('the finder without anchors: the session still starts and the origin stays where it was put', async () => {
  const x = fakeXr({ anchors: false, features: ['local-floor'] });
  const root = fakeRoot();
  const finder = xrJoined({ xr: x.xr, bind: async () => ({}), space: () => SPACE, makeTransform: (p, q) => ({ p, q }), now: () => 0 });
  await finder.start(root);
  const { a, b } = bottom(FLAT);
  x.fire('select', a); x.fire('select', [b[0] + 0.004, b[1], b[2]]);
  assert.equal(finder.update(root, x.frame()), true);
  assert.equal(finder.hold.anchor, null); assert.match(finder.status(finder.hold), /no-anchor \(no anchors here\) edge 16\.4cm/);
  x.fire('select'); // nothing
  finder.stop(); await settle(); assert.equal(x.world.ended, 1);
});


test('the finder with two rows: the reference taken is known by the length between the points, and the root gets its scale', async () => {
  const x = fakeXr({ anchors: false, features: ['local-floor'] });
  const root = fakeRoot();
  const finder = xrJoined({ xr: x.xr, bind: async () => ({}), space: () => SPACE2, makeTransform: (p, q) => ({ p, q }), now: () => 0 });
  await finder.start(root);
  x.fire('select', [-2, 1, -5]); x.fire('select', [1.9, 1, -5]);                 // 3.9 m apart: the wide one
  assert.equal(finder.origin.ref, WIDE); near(root.scale.toArray(), [8, 8, 8]); near(root.position.toArray(), [-0.05, 1, -5]);
  assert.match(finder.status(finder.hold), /edge 390\.0cm/);
  finder.retake();
  x.fire('select', [0, 0.7, 0]); x.fire('select', [0.16, 0.7, 0]);               // 0.16 m apart: the small flat one
  assert.equal(finder.origin.ref, FLAT); near(root.scale.toArray(), [1, 1, 1]); near(root.position.toArray(), [0.08, 0.7, -0.08]);
  finder.stop(); await settle();
  // without a space from the page the finder does not start
  await assert.rejects(xrJoined({ xr: x.xr, bind: async () => ({}) }).start(fakeRoot()), /needs space/);
});

// ---- U5: the two corners of the chosen row, the anchor at the reference's point, a changed space put again ----
// the two rows of U6's proposal (the delivery agreement's `space`, version 2): only here, no page's space is changed
const U6_WALL = { id: 'wide-upright', image: { data: '/app/marker/keyimages.mind', target: 0 }, width_m: 4.0, aspect: 0.5625, height_m: 2.25, placement: 'wall', in_world: { position: [0, 0, 0], yaw_deg: 0 }, world_scale: 8 };
const U6_FLOOR = { id: 'small-flat', image: { data: '/app/marker/keyimages.mind', target: 1 }, width_m: 0.18, aspect: 1, height_m: 0.18, placement: 'floor', in_world: { position: [0, 0, 0.09], yaw_deg: 0 }, world_scale: 1 };
const U6 = { version: 2, refs: [U6_WALL, U6_FLOOR], camera_vfov_deg: 60 };
// a World put the way the agreement says, from a row found at `point` with its level right turned by `turn` about +Y
const truth = (ref, point, turn) => {
  const right = [Math.cos(turn), 0, -Math.sin(turn)];
  return worldFromReference({ point, right, up: [0, 1, 0] }, ref);
};
// the finder, taken through: A and B are the row's bottom corners in the room of that World
async function takeCorners(ref, world, spaceFn, { anchors = true } = {}) {
  const x = fakeXr({ anchors, features: anchors ? ['local-floor', 'anchors'] : ['local-floor'] });
  const root = fakeRoot(), xrSpace = { name: 'local-floor' };
  const finder = xrJoined({ xr: x.xr, bind: async () => xrSpace, space: spaceFn, makeTransform: (p, q) => ({ p, q }), now: () => 0 });
  await finder.start(root);
  const c = refCorners(ref);
  x.world.head = fromWorld(world, [0, 1.6 / ref.world_scale, 1.5 / ref.world_scale]);   // on the reading side
  x.fire('select', fromWorld(world, c.bl)); x.fire('select', fromWorld(world, c.br));
  return { x, root, finder };
}
// does the root draw World points where `world` says?
const sameWorld = (root, world, eps = 1e-6) => {
  root.updateMatrixWorld(true);
  for (const p of [[0, 0, 0], [0.5, 0, 0], [0, 0.4, 0], [0.2, 0.1, -0.7]]) near(root.localToWorld(new THREE.Vector3(...p)).toArray(), fromWorld(world, p), eps);
};

for (const [name, ref, point, turn] of [['the floor row (small-flat)', U6_FLOOR, [0.6, 0.72, -1.1], 0.8], ['the wall row (wide-upright)', U6_WALL, [-1.5, 0.9, -6], -0.4]]) {
  test(`U5 ${name}: the two corners give the World of the one rule (origin-space.js), the anchor is at the reference's point, the numbers are for reading out`, async () => {
    const world = truth(ref, point, turn);
    const { x, root, finder } = await takeCorners(ref, world, () => U6);
    assert.equal(finder.state, 'kept'); assert.equal(finder.origin.ref, ref); assert.equal(finder.swapped, false);
    sameWorld(root, world); near(root.scale.toArray(), [ref.world_scale, ref.world_scale, ref.world_scale]);
    near(finder.origin.point, point);                                         // the reference's point: the middle of the bottom edge
    near(toWorld(finder.origin, point), ref.in_world.position);               // … at its row's place in the World
    const m = finder.measured();
    near([m.width, m.bottom, m.rise, m.refWidth], [ref.width_m, point[1], 0, ref.width_m]); assert.equal(m.ref, ref.id);
    assert.match(finder.status(finder.hold), new RegExp(`edge ${(ref.width_m * 100).toFixed(1)}cm bottom ${(point[1] * 100).toFixed(1)}cm ref ${ref.id}`));
    // the anchor: made at the reference's point, turned as its level frame (not at the World's origin)
    finder.update(root, x.frame()); await settle();
    const an = x.world.anchors[0];
    near(an.p, point);
    near(new THREE.Vector3(1, 0, 0).applyQuaternion(new THREE.Quaternion(...an.q)).toArray(), [Math.cos(turn), 0, -Math.sin(turn)]);
    // the root drawn from the anchor is the same World; the anchor moved by the device: the World moves with it, rigidly
    finder.update(root, x.frame()); sameWorld(root, world);
    const shift = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), 0.05);
    an.p = [point[0] + 0.02, point[1] - 0.01, point[2] + 0.03]; an.q = shift.clone().multiply(new THREE.Quaternion(...an.q)).toArray();
    finder.update(root, x.frame());
    sameWorld(root, truth(ref, an.p, turn + 0.05));
    finder.stop(); await settle();
  });
}

test('U5 a changed space: the World is put again from the points already taken, the anchor stays, no taking again', async () => {
  let space = U6;
  const world = truth(U6_FLOOR, [1, 0.7, -2], 1.1);
  const { x, root, finder } = await takeCorners(U6_FLOOR, world, () => space);
  finder.update(root, x.frame()); await settle();
  const an = x.world.anchors[0], states = [];
  finder.onState = (s) => states.push(s);
  // the operator moves the floor row in the World and turns it: a new space object from the page
  const moved = { ...U6_FLOOR, in_world: { position: [0.5, 0, 1.2], yaw_deg: 30 } };
  space = { ...U6, refs: [U6_WALL, moved] };
  finder.update(root, x.frame());
  assert.equal(finder.state, 'kept'); assert.equal(finder.origin.ref, moved); assert.equal(x.world.anchors.length, 1); assert.equal(an.deleted, false);
  assert.deepEqual(states, ['kept']);
  sameWorld(root, worldFromReference({ point: [1, 0.7, -2], right: [Math.cos(1.1), 0, -Math.sin(1.1)], up: [0, 1, 0] }, moved));
  near(toWorld(finder.origin, [1, 0.7, -2]), [0.5, 0, 1.2]);
  // the same object again: nothing is worked out again
  const o = finder.origin; finder.update(root, x.frame()); assert.equal(finder.origin, o);
  // a scale change (world_scale 2): the root's scale follows
  space = { ...U6, refs: [U6_WALL, { ...moved, world_scale: 2 }] }; finder.update(root, x.frame());
  near(root.scale.toArray(), [2, 2, 2]); near(toWorld(finder.origin, [1, 0.7, -2]), [0.5, 0, 1.2]);
  // a space with no usable row: the World stays, a note says why
  const kept = root.position.toArray();
  space = { version: 2, refs: [] }; finder.update(root, x.frame());
  near(root.position.toArray(), kept); assert.equal(finder.note, 'xr.why.no-reference');
  space = U6; finder.update(root, x.frame()); assert.equal(finder.note, ''); sameWorld(root, world);
  // without anchors too: the root is put again at once
  const n = await takeCorners(U6_FLOOR, world, () => space, { anchors: false });
  space = { ...U6, refs: [U6_WALL, moved] }; n.finder.update(n.root, n.x.frame());
  sameWorld(n.root, worldFromReference({ point: [1, 0.7, -2], right: [Math.cos(1.1), 0, -Math.sin(1.1)], up: [0, 1, 0] }, moved));
  finder.stop(); n.finder.stop(); await settle();
});

test('U5 no usable row when the second corner is taken: a note says so, the first corner is kept; a pull while kept counts', async () => {
  let space = { version: 2, refs: [] };
  const x = fakeXr({ anchors: false, features: ['local-floor'] });
  const root = fakeRoot();
  const finder = xrJoined({ xr: x.xr, bind: async () => ({}), space: () => space, makeTransform: (p, q) => ({ p, q }), now: () => 0 });
  await finder.start(root);
  x.fire('select', [0, 0.7, 0]); x.fire('select', [0.18, 0.7, 0]);
  assert.equal(finder.state, 'point-b'); assert.equal(finder.note, 'xr.why.no-reference'); assert.equal(finder.points.length, 1);
  x.fire('select', [0.01, 0.7, 0]); assert.equal(finder.note, 'xr.why.too-close');
  space = U6; x.fire('select', [0.18, 0.7, 0]); assert.equal(finder.state, 'kept'); assert.equal(finder.origin.ref, U6_FLOOR);
  assert.equal(finder.shown, 0); x.fire('select', [5, 5, 5]); assert.equal(finder.shown, 1); assert.equal(finder.state, 'kept');
  finder.stop(); await settle();
});

test('U5 the guide: the outline of the chosen row by its placement (floor: level, wall: upright), the width and the height in the line', async () => {
  const { xrGuide } = await imp(path.join(staticDir, 'origin-xr.js'));
  const drawn = [];
  const canvas = { width: 0, height: 0, getContext: () => ({ clearRect() {}, fillRect() {}, fillText: (t) => drawn.push(t), set fillStyle(v) {}, set font(v) {}, set textBaseline(v) {} }) };
  const had = globalThis.document; globalThis.document = { createElement: () => canvas };
  try {
    const text = { 'xr.kept': 'W {edge} H {height} {ref} {size}', 'xr.kept-no-anchor': 'w {edge} h {height} {ref} {size}', 'xr.noted': '{say} ({note})', 'xr.why.no-reference': 'none' };
    for (const [ref, point, upright] of [[U6_FLOOR, [0.6, 0.72, -1.1], false], [U6_WALL, [-1.5, 0.9, -6], true]]) {
      const world = truth(ref, point, 0.3);
      const { x, root, finder } = await takeCorners(ref, world, () => U6, { anchors: false });
      const scene = new THREE.Scene(); scene.add(root);
      const guide = xrGuide(THREE, { hold: () => finder.hold, scene, root, finder, text });
      guide.update(x.frame(), 0);
      assert.equal(guide.outline.visible, true); assert.equal(guide.outline.children.length, 4);
      // the top bar (tr -> tl) in the room: above the bottom edge for the wall, level with it (behind) for the floor
      root.updateMatrixWorld(true);
      const top = guide.outline.children[2].getWorldPosition(new THREE.Vector3()).toArray();
      const h = refHeight(ref);
      if (upright) near([top[1] - point[1]], [h], 1e-6); else near([top[1] - point[1]], [0], 1e-6);
      assert.equal(drawn.at(-1), `w ${(ref.width_m * 100).toFixed(1)} h ${(point[1] * 100).toFixed(1)} ${ref.id} ${(ref.width_m * 100).toFixed(1)}`);
      guide.update(x.frame(), 9); assert.equal(guide.group.children.at(-1).visible, false);   // gone after showS
      x.fire('select', [9, 9, 9]); guide.update(x.frame(), 9.5); assert.equal(guide.group.children.at(-1).visible, true); // a pull shows it again
      guide.dispose(); finder.stop(); await settle();
    }
  } finally { globalThis.document = had; }
});

// ---- F1: finders say what they saw; keepers alone write the root
test('F1 finders never write the root (their code does not name it, Origin hands it to the keeper only); the observation, the quality and the sensors\' port', async () => {
  const { observedKeeper, worldOf } = await imp(path.join(staticDir, 'origin.js'));
  const fs = await import('node:fs');
  const cut = (file, from, to) => { const s = fs.readFileSync(path.join(staticDir, file), 'utf8'), a = s.indexOf(from), b = s.indexOf(to, a); assert.ok(a >= 0 && b > a, file); return s.slice(a, b); };
  for (const [file, from, to] of [['origin-image.js', 'class ImageFinder', 'export function imageFinder'], ['origin-xr.js', 'class XrTwoPointFinder', 'export function xrTwoPointFinder']]) {
    assert.doesNotMatch(cut(file, from, to), /\broot\b/, `${file}: the finder names the root`);
  }
  const started = [], root = fakeRoot(), origin = new Origin(root);
  registerFinder('f1', ({ observe }) => ({ name: 'f1', observe, start(...a) { started.push(a.length); }, stop() {} }));
  const finder = await origin.use('f1');
  assert.deepEqual(started, [0]); assert.equal(origin.keeper.name, 'observed');
  // an observation goes to the keeper and to whoever listens; the quality says tracked / held (for how long) / none
  const heard = [], states = [];
  origin.onObserve((o) => heard.push(o)); origin.onQuality((q, was) => states.push(`${was.state}>${q.state}`));
  assert.equal(origin.update(), false); assert.equal(origin.quality.state, 'none');
  const o = { t: 5, ref: FLAT.id, row: FLAT, point: [0.1, -0.2, -1], right: [1, 0, 0], up: [0, 0, -1] };
  finder.observe(o);
  sameWorld(root, worldOf(o)); assert.equal(origin.update(), true);
  finder.observe({ t: 6, lost: true });
  const at = root.position.toArray();
  assert.equal(origin.update(), false); assert.equal(origin.quality.state, 'held'); assert.ok(origin.quality.held_s >= 0); near(root.position.toArray(), at);
  finder.observe({ t: 7, reset: true }); origin.update();
  assert.deepEqual(states, ['none>tracked', 'tracked>held', 'held>none']); assert.equal(heard.length, 3);
  // the sensors' port: 'observed' takes none; a keeper with motion() gets the samples as they are (the page's choice of keeper)
  assert.equal(origin.wantsMotion, false); origin.motion({ t: 1 });
  const got = [];
  await origin.use('f1', { keeper: () => ({ ...observedKeeper(), name: 'fused', motion: (s) => got.push(s) }) });
  assert.equal(origin.keeper.name, 'fused'); assert.equal(origin.wantsMotion, true);
  origin.motion({ t: 2, rate: [1, 2, 3], gravity: [0, 9.8, 0] });
  assert.deepEqual(got, [{ t: 2, rate: [1, 2, 3], gravity: [0, 9.8, 0] }]);
});

// ---- the keeper 'fused' (origin-fuse.js): the observations and the motion sensors (F2: the tilt; G1: one way, the gyro carries the World) ----
const { fusedKeeper, leverLearner, offerFuse, arc, turn, pull, FUSE_DEFAULTS } = await imp(path.join(staticDir, 'origin-fuse.js'));
const { observedKeeper } = await imp(path.join(staticDir, 'origin.js'));
const { cameraVec, cameraUp, motionSource } = await imp(path.join(staticDir, 'motion.js'));

// A room with +Y up; the World is the room; FLAT lies on its floor (right: +X, its top towards -Z). A camera at `c`
// turned by the quaternion `q` (camera -> room) sees the reference and feels gravity; `tip` (degrees about the
// camera's X) is an error of the reference's tilt as the finder gives it.
const V = (a) => new THREE.Vector3(...a);
const rig = (c = [0.05, 0.4, 0.1], q = new THREE.Quaternion().setFromAxisAngle(V([1, 0, 0]), -70 * Math.PI / 180)) => {
  const r = { c: V(c), q, t: 0 };
  const inCam = (v) => v.clone().applyQuaternion(r.q.clone().invert());
  r.up = () => inCam(V([0, 1, 0])).toArray();
  r.truth = () => ({ position: inCam(r.c.clone().negate()).toArray(), quaternion: r.q.clone().invert() });
  r.obs = (tip = 0) => {
    const e = new THREE.Quaternion().setFromAxisAngle(V([1, 0, 0]), tip * Math.PI / 180);
    const dir = (v) => inCam(V(v)).applyQuaternion(e).toArray();
    return { t: r.t, ref: FLAT.id, row: FLAT, point: inCam(V([0, 0, 0.08]).sub(r.c)).toArray(), right: dir([1, 0, 0]), up: dir([0, 0, -1]) };
  };
  // `seconds` of samples at 60 a second while the device turns at `rate` (degrees a second about its own X, Y, Z)
  r.run = (keeper, seconds, rate = [0, 0, 0], sign = 1) => {
    for (let i = 0, n = Math.round(seconds * 60); i < n; i++) {
      const w = V(rate).multiplyScalar(Math.PI / 180 / 60), a = w.length();
      if (a > 0) r.q.multiply(new THREE.Quaternion().setFromAxisAngle(w.normalize(), a));
      r.t += 1000 / 60;
      keeper.motion({ t: r.t, rate, gravity: r.up().map((v) => v * 9.81 * sign), interval: 16.667, angle: 0 });
    }
  };
  return r;
};
const yOf = (o) => V([0, 1, 0]).applyQuaternion(o.quaternion).toArray();
const degBetween = (a, b) => Math.acos(Math.min(1, Math.abs(V(a).normalize().dot(V(b).normalize())) > 1 ? 1 : V(a).normalize().dot(V(b).normalize()))) * 180 / Math.PI;
const turnDeg = (qa, qb) => 2 * Math.acos(Math.min(1, Math.abs(qa.dot(qb)))) * 180 / Math.PI;

test('F2 the one formula device -> camera (cameraVec), and the shortest turn', () => {
  near(cameraVec([1, 2, 3], 0), [1, 2, 3]);
  near(cameraVec([1, 0, 0], 90), [0, 1, 0]);                       // v_camera = Rz(angle) v_device
  assert.equal(cameraVec([1, null, 0], 0), null);
  near(cameraUp([0, 9.81, 0], 90), [-1, 0, 0]);                    // cameraUp is cameraVec made a unit vector
  assert.equal(cameraUp([0, 3, 0], 0, { min: 8.8, max: 10.8 }), null);
  near(turn(arc([0, 0, 1], [0, 1, 0]), [0, 0, 1]), [0, 1, 0]);
  near(turn(arc([0, 0, 1], [0, 0, 1]), [1, 2, 3]), [1, 2, 3]);
  near(turn(arc([0, 0, 1], [0, 0, -1]), [0, 0, 1]), [0, 0, -1]);   // opposite: half a turn
});

test('F2 fused without samples is the keeper of before: seen, lost, seen again, reset give the same root and quality', () => {
  let clock = 0;
  const a = fusedKeeper({ now: () => clock }), b = observedKeeper({ now: () => clock });
  const ra = new THREE.Object3D(), rb = new THREE.Object3D();
  a.start(ra); b.start(rb);
  assert.equal(a.name, 'fused'); assert.equal(typeof a.motion, 'function');
  const r = rig();
  const steps = [r.obs(3), { t: 1, lost: true }, null, r.obs(-2), { t: 2, reset: true }, { t: 3, lost: true }, r.obs(0), { t: 4, ref: 'x', row: null }];
  for (const o of steps) {
    clock += 700;
    if (o) { a.observe(o); b.observe(o); }
    assert.deepEqual(a.update(ra), b.update(rb));
    assert.deepEqual(ra.position.toArray(), rb.position.toArray());
    assert.deepEqual(ra.quaternion.toArray(), rb.quaternion.toArray());
    assert.equal(ra.scale.x, rb.scale.x);
  }
  assert.deepEqual(a.status(), { motion: 'none', used: 'reference', angle_deg: null, disagree: 0, carried: false, off_deg: null, off_m: null, moved: false, rejected: 0, sightings: 3, by_up: 0, by_gyro: 0, sign_turned: 0, samples: 0, lever_m: 0, lever: [0, 0, 0], lever_pairs: 0, lever_cut: 0, lever_renewed: 0, bias_dps: 0, explained: null, explain_n: 0, unexplained: false, unchecked: false, up_unused: false, uncarried: false, unstepped: false, stepped: 0, gravity_sign: 1, rate_sign: 1, delay_ms: FUSE_DEFAULTS.delay_ms });
});

test('F2 seen: the World\'s up is gravity\'s (the reference\'s tilt error stays out), its place and heading the observation\'s; gravity that disagrees is not used', () => {
  const r = rig();
  const k = fusedKeeper({ now: () => r.t }), o = observedKeeper({ now: () => r.t });
  const rk = new THREE.Object3D(), ro = new THREE.Object3D();
  k.start(rk); o.start(ro);
  r.run(k, 1);
  const seen = r.obs(5);                                   // the finder gives the reference tipped by 5 degrees
  k.observe(seen); o.observe(seen);
  assert.ok(degBetween(yOf(ro), r.up()) > 4.9, 'without the sensors the error is the World\'s');
  assert.ok(degBetween(yOf(rk), r.up()) < 0.01, `fused: ${degBetween(yOf(rk), r.up())}`);
  assert.deepEqual(k.update(rk), { state: 'tracked', held_s: 0 });
  const s = k.status();
  assert.equal(s.used, 'gravity'); assert.equal(s.motion, 'on'); assert.ok(Math.abs(s.angle_deg - 5) < 0.01); assert.equal(s.samples, 60);
  // the reference's point is where the observation says: the World's point [0, 0, 0.08] lands on it
  near(rk.localToWorld(V([0, 0, 0.08])).toArray(), seen.point, 1e-9);
  // the heading is the observation's: the World's X is the reference's right made level
  const x = V([1, 0, 0]).applyQuaternion(rk.quaternion), want = V(seen.right).sub(V(r.up()).multiplyScalar(V(seen.right).dot(V(r.up())))).normalize();
  near(x.toArray(), want.toArray(), 1e-9);

  // a device that reads gravity the other way round: up disagrees with the floor's tilt -> the observation as it is
  const r2 = rig(), k2 = fusedKeeper({ now: () => r2.t }), rk2 = new THREE.Object3D();
  k2.start(rk2); r2.run(k2, 1, [0, 0, 0], -1);
  k2.observe(r2.obs(5));
  assert.deepEqual(rk2.quaternion.toArray(), ro.quaternion.toArray());
  assert.equal(k2.status().used, 'reference'); assert.equal(k2.status().disagree, 1); assert.ok(k2.status().angle_deg > 170);
  // told the sign by the page, the same samples are used
  const r3 = rig(), k3 = fusedKeeper({ fuse: { gravity_sign: -1 }, now: () => r3.t }), rk3 = new THREE.Object3D();
  k3.start(rk3); r3.run(k3, 1, [0, 0, 0], -1);
  k3.observe(r3.obs(5));
  assert.equal(k3.status().used, 'gravity'); assert.ok(degBetween(yOf(rk3), r3.up()) < 0.01);
  // sensors that stopped (older than stale_ms): as without
  r.t += FUSE_DEFAULTS.stale_ms + 1;
  k.observe(r.obs(5));
  assert.deepEqual(rk.quaternion.toArray(), ro.quaternion.toArray()); assert.equal(k.status().motion, 'stale');
});

// The rig's observations show the camera as it is now: the keeper is told so (delay_ms: 0) except where the delay is the matter.
const NOW = { delay_ms: 0 };

test('G1 lost: turning left and right (about up) and tilting keep the World where it is in the room; after a gap it is carried from where it was', () => {
  const r = rig();
  const k = fusedKeeper({ fuse: NOW, now: () => r.t }), o = observedKeeper({ now: () => r.t }), rk = new THREE.Object3D(), ro = new THREE.Object3D();
  k.start(rk); o.start(ro);
  r.run(k, 1);
  k.observe(r.obs()); k.observe({ t: r.t, lost: true }); o.observe(r.obs()); o.observe({ t: r.t, lost: true });
  const lostAt = r.t;
  r.run(k, 1, r.up().map((v) => v * 30));                  // 30 degrees to the left, about up
  r.run(k, 1, [25, 0, 0]);                                 // and the top comes up
  r.run(k, 2, r.up().map((v) => v * -40));                 // 80 degrees to the right
  const q = k.update(rk);
  assert.equal(q.state, 'held'); assert.ok(Math.abs(q.held_s - (r.t - lostAt) / 1000) < 1e-9);
  assert.equal(k.status().carried, true);
  assert.ok(turnDeg(ro.quaternion, r.truth().quaternion) > 40, 'without the sensors the World goes with the device');
  assert.ok(turnDeg(rk.quaternion, r.truth().quaternion) < 0.5, `turn: ${turnDeg(rk.quaternion, r.truth().quaternion)}`);
  assert.ok(rk.position.distanceTo(V(r.truth().position)) < 0.005);
  // the rates read the other way round (rate_sign told wrong): the heading goes the wrong way (what ?rsign is for)
  const r2 = rig(), k2 = fusedKeeper({ fuse: { ...NOW, rate_sign: -1 }, now: () => r2.t }), rk2 = new THREE.Object3D();
  k2.start(rk2); r2.run(k2, 1); k2.observe(r2.obs()); k2.observe({ t: r2.t, lost: true });
  r2.run(k2, 1, r2.up().map((v) => v * 30)); k2.update(rk2);
  assert.ok(turnDeg(rk2.quaternion, r2.truth().quaternion) > 55);
  // a gap in the samples, with a turn of 15 degrees nobody saw: carried from where the World was
  r.t += 300; r.q.multiply(new THREE.Quaternion().setFromAxisAngle(V(r.up()), 15 * Math.PI / 180));
  r.run(k, 0.1); k.update(rk);
  const off = turnDeg(rk.quaternion, r.truth().quaternion);
  assert.ok(Math.abs(off - 15) < 0.5, `the gap's turn is the error: ${off}`);
  r.run(k, 1, r.up().map((v) => v * 20)); k.update(rk);
  assert.equal(k.status().carried, true);
  assert.ok(Math.abs(turnDeg(rk.quaternion, r.truth().quaternion) - off) < 0.5, 'the turn after the gap is carried');
  // the sensors stop: the World stays as it is, the quality goes on counting; seen again without them: the observation, at once
  const q2 = rk.quaternion.clone();
  r.t += FUSE_DEFAULTS.stale_ms + 1;
  assert.equal(k.update(rk).state, 'held');
  assert.deepEqual(rk.quaternion.toArray(), q2.toArray()); assert.equal(k.status().carried, false);
  k.observe(r.obs());
  assert.deepEqual(k.update(rk), { state: 'tracked', held_s: 0 });
  assert.ok(turnDeg(rk.quaternion, r.truth().quaternion) < 1e-4);
});

test('G1 lost: a tilt the gyro lost (its drift) is pulled back to gravity; the heading is not', () => {
  const r = rig(), k = fusedKeeper({ fuse: { ...NOW, bias_tau_s: 0 }, now: () => r.t }), rk = new THREE.Object3D();
  const kk = { motion: (s) => k.motion({ ...s, rate: [s.rate[0] + 1, s.rate[1], s.rate[2]] }) };   // the gyro reads 1 degree a second too much about X (a tilt)
  k.start(rk); r.run(kk, 1); k.observe(r.obs()); k.observe({ t: r.t, lost: true });
  r.run(kk, 20); k.update(rk);
  assert.ok(degBetween(yOf(rk), r.up()) < 4, `the World's up against gravity: ${degBetween(yOf(rk), r.up())} (20 without the pull)`);
});

test('G1 seen while turning: an observation shows the camera as it was delay_ms before; the gyro carries it to now and the World between observations', () => {
  const late = 7, every = 4;   // samples: the observation arrives 7 samples (117 ms) after its picture, 15 a second
  const off = (keeper) => {
    const r = rig(), rk = new THREE.Object3D(), queue = [], errs = [];
    keeper = keeper(r); keeper.start(rk); r.run(keeper.motion ? keeper : { motion() {} }, 1);
    for (let i = 0; i < 240; i++) {
      r.run(keeper.motion ? keeper : { motion() {} }, 1 / 60, r.up().map((v) => v * 40 * Math.cos(i / 20)));   // swung about up, up to 40 degrees a second
      if (i % every === 0) queue.push({ at: i + late, o: r.obs() });
      while (queue.length && queue[0].at <= i) keeper.observe({ ...queue.shift().o, t: r.t });
      keeper.update(rk);
      if (i > 60) errs.push(turnDeg(rk.quaternion, r.truth().quaternion));
    }
    return Math.max(...errs);
  };
  const told = off((r) => fusedKeeper({ fuse: { delay_ms: late * 1000 / 60 - 0.01 }, now: () => r.t }));   // told: just after the sample the picture was taken with
  const untold = off((r) => fusedKeeper({ fuse: NOW, now: () => r.t }));
  const plain = off((r) => observedKeeper({ now: () => r.t }));
  assert.ok(told < 0.3, `the delay told: ${told}`);
  assert.ok(untold > 2 && plain > 4, `the delay not told: ${untold}; without the sensors: ${plain}`);
});

test('G1 seen: between observations the place goes on at the speed the observations gave; lost, it stays', () => {
  const far = (fuse) => {
    const r = rig(), k = fusedKeeper({ fuse: { ...NOW, ...fuse }, now: () => r.t }), rk = new THREE.Object3D();
    k.start(rk); r.run(k, 1);
    let worst = 0;
    for (let i = 0; i < 20; i++) {
      k.observe(r.obs());
      for (let j = 0; j < 6; j++) { r.c.x += 0.3 / 60; r.run(k, 1 / 60); }   // the camera goes sideways at 0.3 m/s; an observation every 0.1 s
      k.update(rk);
      if (i > 10) worst = Math.max(worst, rk.position.distanceTo(V(r.truth().position)));
    }
    k.observe({ t: r.t, lost: true }); k.update(rk);
    const at = rk.position.clone(); r.run(k, 1); k.update(rk);
    assert.ok(rk.position.distanceTo(at) < 1e-9, 'lost: the speed is 0');
    return worst;
  };
  const on = far({}), offS = far({ speed_gain: 0 });
  assert.ok(on < 0.008, `carried on: ${on}`); assert.ok(offS > 0.02, `not carried on: ${offS}`);
});

test('G1 seen: the gyro\'s drift is learned from what is left between the World and the observations; lost, the World then drifts far less', () => {
  const drift = (fuse) => {
    const r = rig(), k = fusedKeeper({ fuse: { ...NOW, ...fuse }, now: () => r.t }), rk = new THREE.Object3D();
    const kk = { motion: (s) => k.motion({ ...s, rate: s.rate.map((c) => c + 0.5) }) };   // the gyro reads 0.5 degrees a second too much about each axis
    k.start(rk);
    for (let i = 0; i < 200; i++) { r.run(kk, 0.1, [8 * Math.sin(i / 7), 6 * Math.sin(i / 5), 4 * Math.sin(i / 9)]); k.observe(r.obs()); }
    const st = k.status();
    k.observe({ t: r.t, lost: true });
    r.run(kk, 20); k.update(rk);
    return { st, err: turnDeg(rk.quaternion, r.truth().quaternion) };
  };
  const on = drift({}), off = drift({ bias_tau_s: 0 });
  assert.ok(on.st.bias_dps > 0.7 && on.st.bias_dps < 1.0, JSON.stringify(on.st));   // the truth: 0.87
  assert.equal(off.st.bias_dps, 0);
  assert.ok(off.err > 4, `without learning: ${off.err}`);
  assert.ok(on.err < off.err / 3, `learned: ${on.err} against ${off.err}`);
});

test('G1 the estimate\'s correction (pull): dt / (correct_tau_s + dt) and nothing else; another rule can be given', () => {
  const p = pull(FUSE_DEFAULTS);
  near([p({ deg: 1, m: 0, dt: 0.1 }), p({ deg: 40, m: 1, dt: 0.1 }), p({ deg: 10, m: 0, dt: 0.3 }), p({ deg: 10, m: 0, dt: Infinity })], [0.5, 0.5, 0.75, 1]);
  const turned = (deg, correct) => {
    const r = rig(), k = fusedKeeper({ fuse: NOW, correct, now: () => r.t }), rk = new THREE.Object3D(), errs = [];
    k.start(rk); r.run(k, 1); k.observe(r.obs()); k.observe({ t: r.t, lost: true });
    r.q.multiply(new THREE.Quaternion().setFromAxisAngle(V(r.up()), deg * Math.PI / 180));   // a turn the gyro did not see
    r.run(k, 0.5); k.update(rk); errs.push(turnDeg(rk.quaternion, r.truth().quaternion));
    for (let i = 0; i < 3; i++) { k.observe(r.obs()); k.update(rk); errs.push(turnDeg(rk.quaternion, r.truth().quaternion)); r.run(k, 0.1); }
    return { errs, st: k.status() };
  };
  near(turned(10).errs, [10, 10 / 6, 10 / 12, 10 / 24], 0.05);   // 0.5 s after the observation before: 5/6 of it, then half at each observation 0.1 s apart
  near(turned(40).errs, [40, 40 / 6, 40 / 12, 40 / 24], 0.1);    // far or near, after lost or not: the same rule
  near(turned(40, () => 0.25).errs.slice(0, 3), [40, 30, 22.5], 0.05);   // another rule
  near(turned(10, () => 0).errs, [10, 10, 10, 10], 0.05);
  assert.ok(Math.abs(turned(10, () => 0).st.off_deg - 10) < 0.05, 'status().off_deg: the last difference');
});

// B: what is drawn is the estimate. Seen, lost, a turn the gyro did not see (about up), 0.5 s, then it can be seen again.
const back = (deg, { fuse = {} } = {}) => {
  const r = rig(), rk = new THREE.Object3D();
  const k = fusedKeeper({ fuse: { delay_ms: 0, ...fuse }, now: () => r.t });
  k.start(rk); r.run(k, 1); k.observe(r.obs()); k.update(rk);
  k.observe({ t: r.t, lost: true });
  r.q.multiply(new THREE.Quaternion().setFromAxisAngle(V(r.up()), deg * Math.PI / 180));
  r.run(k, 0.5); k.update(rk);
  return { r, k, rk };
};

test('B seen again: what is drawn is the estimate — the first sighting puts nearly all of the difference right in one go, nothing slides between sightings', () => {
  for (const deg of [10, 40]) {
    const { r, k, rk } = back(deg);
    assert.ok(!('behind_deg' in k.status()) && !('behind_m' in k.status()), 'no second World: nothing is behind');
    const q0 = rk.quaternion.clone();
    k.observe(r.obs()); k.update(rk);
    near([k.status().off_deg, turnDeg(rk.quaternion, q0)], [deg, deg * 5 / 6], 0.05);   // 0.5 s since the last sighting: 0.5 / (correct_tau_s 0.1 + 0.5) of it, drawn at once
    assert.ok(turnDeg(rk.quaternion, r.truth().quaternion) < deg / 6 + 0.05, 'what is drawn is within a sixth of the truth');
    const q1 = rk.quaternion.clone(); r.run(k, 0.5); k.update(rk);   // held still, no observation
    assert.ok(turnDeg(rk.quaternion, q1) < 0.05, `between sightings what is drawn stays: ${turnDeg(rk.quaternion, q1)}`);
    for (let i = 0; i < 12; i++) { r.run(k, 1 / 15); k.observe(r.obs()); k.update(rk); }
    assert.ok(turnDeg(rk.quaternion, r.truth().quaternion) < 0.3, `the rest is taken by the next sightings: ${turnDeg(rk.quaternion, r.truth().quaternion)}`);
    assert.equal(k.update(rk).state, 'tracked');   // the quality's borders are as before
  }
});

test('L1 the centre: the lever is found from pairs of pictures (y = (G - 1) lever); a pair no turn in the hand explains is cut; another centre is taken after lever_renew_n pairs it explains', () => {
  const Q = (axis, deg) => { const n = Math.hypot(...axis), a = deg * Math.PI / 360; return [...axis.map((c) => c / n * Math.sin(a)), Math.cos(a)]; };
  const said = (g, l) => turn(g, l).map((c, i) => c - l[i]);
  const L = leverLearner(), l = [0.03, 0.2, -0.3];
  assert.equal(L.pair(Q([0, 1, 0], 1), said(Q([0, 1, 0], 1), l), 0.07), null); assert.equal(L.pairs, 0, 'a turn under lever_min_deg says nothing');
  const turns = [Q([0, 1, 0], 12), Q([1, 0, 0], -8), Q([0.6, 0.8, 0], 15), Q([0, 1, 0], -10), Q([1, 0.2, 0], 9)];
  for (let i = 0; i < 40; i++) assert.equal(L.pair(turns[i % 5], said(turns[i % 5], l), 0.07), null);
  near(L.lever, l, 0.02); assert.equal(L.pairs, 40); assert.equal(L.cut, 0);
  // cut: a lever longer than lever_max_m, a centre in front of the camera, the point gone along the axis
  const g = Q([0, 1, 0], 5), before = [...L.lever];
  assert.equal(L.pair(g, [0.3, 0, 0], 0.07), 'far');
  assert.equal(L.pair(g, said(g, [0, 0, 0.4]), 0.07), 'front');
  assert.equal(L.pair(g, [0, 0.05, 0], 0.07), 'along');
  assert.equal(L.cut, 3); assert.deepEqual(L.lever, before); assert.equal(L.pairs, 40);
  // held another way: the pairs of another centre are kept aside (the lever stays), then that lever is taken
  const l2 = [0, 0.05, -0.05], g2 = Q([0, 1, 0], 15), why = [];
  for (let i = 0; i < 4; i++) { why.push(L.pair(g2, said(g2, l2), 0.07)); if (i < 1) assert.deepEqual(L.lever, before); }   // from the second (L2: in doubt) the lever in use is the other
  assert.deepEqual(why, ['off', 'off', 'off', 'renewed']); assert.equal(L.renewed, 1);
  assert.ok(Math.abs(L.lever[0]) < 0.01 && Math.abs(L.lever[2] + 0.05) < 0.01, `${L.lever}`);   // across the turns' axis; along it nothing is seen
  // the screen turned: what was learned weighs less, the lever is about the same
  const n = Math.hypot(...L.lever); L.regrip();
  assert.ok(Math.hypot(...L.lever) <= n && Math.hypot(...L.lever) > 0.5 * n);
  // not learned (lever_tau_s 0), not judged (0 / negative)
  const off = leverLearner({ ...FUSE_DEFAULTS, lever_tau_s: 0 }); off.pair(g2, said(g2, l), 0.07); assert.deepEqual(off.lever, [0, 0, 0]);
  const free = leverLearner({ ...FUSE_DEFAULTS, lever_max_m: 0, lever_front_m: -1, lever_off_m: 0 });
  assert.equal(free.pair(g, [0.3, 0, 0], 0.07), null); assert.equal(free.pair(g, said(g, [0, 0, 0.4]), 0.07), null); assert.equal(free.cut, 0);
});

test('L1 lost: turned about a centre away from the camera (an arm), the World stays in the room by the lever learned while seen; not learned, it is off by the arm\'s chord', () => {
  const r = rig(), lever = V([0.02, 0.05, -0.35]);        // from the centre to the camera, the camera's space: the centre is behind the camera
  const k = fusedKeeper({ fuse: NOW, now: () => r.t }), k0 = fusedKeeper({ fuse: { ...NOW, lever_tau_s: 0 }, now: () => r.t }), rk = new THREE.Object3D(), r0 = new THREE.Object3D();
  k.start(rk); k0.start(r0);
  const both = { motion: (s) => { k.motion(s); k0.motion(s); } }, centre = r.c.clone().sub(lever.clone().applyQuaternion(r.q));
  const swing = (seconds, dps, seen) => { for (let i = 0, n = Math.round(seconds * 60); i < n; i++) {
    r.run(both, 1 / 60, r.up().map((v) => v * dps)); r.c = centre.clone().add(lever.clone().applyQuaternion(r.q));
    if (seen && i % 4 === 3) { k.observe(r.obs()); k0.observe(r.obs()); } } };
  r.run(both, 1); k.observe(r.obs()); k0.observe(r.obs());
  swing(1, 40, true); swing(2, -40, true); swing(1, 40, true);
  const s = k.status(), a = V(r.up()), across = lever.clone().sub(a.clone().multiplyScalar(lever.dot(a)));   // the part along the turns' axis is not seen
  assert.ok(V(s.lever).distanceTo(across) < 0.02, `${s.lever} vs ${across.toArray()}`);
  assert.ok(Math.abs(s.lever_m - across.length()) < 0.02); assert.ok(s.lever_pairs > 30); assert.equal(s.lever_cut, 0);
  assert.equal(k0.status().lever_m, 0); assert.equal(k0.status().lever_pairs, 0);
  k.observe({ t: r.t, lost: true }); k0.observe({ t: r.t, lost: true });
  swing(1.5, 40, false);                                   // 60 degrees, nothing seen
  k.update(rk); k0.update(r0);
  const want = V(r.truth().position);
  assert.ok(rk.position.distanceTo(want) < 0.02, `with the lever: ${rk.position.distanceTo(want)}`);
  assert.ok(r0.position.distanceTo(want) > 0.8 * across.length(), `about the camera (60 degrees: the chord is the lever's length across the axis): ${r0.position.distanceTo(want)}`);
  assert.ok(turnDeg(rk.quaternion, r.truth().quaternion) < 0.5);
  // seen again: a step sideways with the centre kept in sight (a turn about a point in front) is not learned from
  k.observe(r.obs()); const kept = k.status().lever_m, front = V([0, -0.47, 0.17]),   /* the centre: 0.5 m ahead, across up */ about = r.c.clone().sub(front.clone().applyQuaternion(r.q));
  for (let i = 0; i < 60; i++) { r.run(both, 1 / 60, r.up().map((v) => v * 30)); r.c = about.clone().add(front.clone().applyQuaternion(r.q)); if (i % 4 === 3) k.observe(r.obs()); }
  assert.ok(k.status().lever_cut > 5, `cut: ${k.status().lever_cut}`); assert.ok(Math.abs(k.status().lever_m - kept) < 0.02);
});

test('G1 lost: gravity out of range for long (walking) makes the quality say moved; a still phone does not', () => {
  const r = rig(), k = fusedKeeper({ fuse: NOW, now: () => r.t }), rk = new THREE.Object3D();
  k.start(rk); r.run(k, 1); k.observe(r.obs()); k.observe({ t: r.t, lost: true });
  r.run(k, 1); assert.equal(k.update(rk).moved, undefined); assert.equal(k.status().moved, false);
  for (let i = 0; i < 60; i++) { r.t += 1000 / 60; k.motion({ t: r.t, rate: [0, 0, 0], gravity: r.up().map((v) => v * (i % 2 ? 13 : 6.5)), angle: 0 }); }
  assert.deepEqual(k.update(rk).moved, true); assert.equal(k.status().moved, true);
  k.observe(r.obs()); assert.deepEqual(k.update(rk), { state: 'tracked', held_s: 0 });
  k.observe({ t: r.t, lost: true }); assert.equal(k.update(rk).moved, undefined, 'counted again from each loss');
});

test('G1 seen: an observation turned over (against the gyro) is not taken; after reject_max in a row the next is', () => {
  const r = rig(), k = fusedKeeper({ fuse: NOW, now: () => r.t }), rk = new THREE.Object3D();
  k.start(rk); r.run(k, 1); k.observe(r.obs());
  const flipped = () => { const o = r.obs(); return { ...o, point: o.point.map((c, i) => c + 0.15 * o.up[i]), right: o.right.map((c) => -c) }; };
  r.run(k, 0.05, [20, 0, 0]); k.observe(flipped()); k.update(rk);
  assert.equal(k.status().rejected, 1);
  assert.ok(turnDeg(rk.quaternion, r.truth().quaternion) < 0.5, 'carried by the gyro');
  r.run(k, 0.05); k.observe(r.obs());
  assert.ok(turnDeg(rk.quaternion, r.truth().quaternion) < 0.01, 'a right one is taken');
  for (let i = 0; i < FUSE_DEFAULTS.reject_max + 1; i++) { r.run(k, 0.05); k.observe(flipped()); }
  assert.equal(k.status().rejected, 1 + FUSE_DEFAULTS.reject_max);
  assert.ok(turnDeg(rk.quaternion, r.truth().quaternion) > 30, 'taken (by its part) after reject_max in a row');
  // reject_deg 0: everything is taken
  const r2 = rig(), k2 = fusedKeeper({ fuse: { ...NOW, reject_deg: 0 }, now: () => r2.t });
  k2.start(new THREE.Object3D()); r2.run(k2, 1); k2.observe(r2.obs()); r2.run(k2, 0.05);
  const o2 = r2.obs(); k2.observe({ ...o2, right: o2.right.map((c) => -c) });
  assert.equal(k2.status().rejected, 0);
});

test('F2 the page\'s side: one subscriber on the page\'s motion source hands the samples to the origin; where asking is needed, it is asked inside the first tap', async () => {
  const listeners = {};
  let asked = 0;
  const env = { DeviceMotionEvent: { requestPermission: () => { asked++; return Promise.resolve('granted'); } }, screen: { orientation: { angle: 0, addEventListener() {} } },
    addEventListener: (n, f) => { listeners[n] = f; }, removeEventListener: (n) => { delete listeners[n]; } };
  const taps = [];
  const doc = { addEventListener: (n, f, c) => taps.push([n, f, c]), removeEventListener: (n, f) => { const i = taps.findIndex((x) => x[1] === f); if (i >= 0) taps.splice(i, 1); } };
  const got = [];
  const origin = { keeper: null, motion: (s) => got.push(s) };
  const f = offerFuse({ origin, fuse: { gravity_sign: -1 }, env, doc });
  assert.equal(f.source, motionSource(env)); assert.equal(f.source.subscribers, 1); assert.equal(f.source.listeners, 1);
  assert.equal(asked, 0); assert.equal(taps.length, 1); assert.deepEqual([taps[0][0], taps[0][2]], ['click', true]);
  taps[0][1]();                                            // the tap: asked at once, the listener is gone
  assert.equal(asked, 1); assert.equal(taps.length, 0);
  assert.equal(await f.source.ask(), 'granted'); assert.equal(asked, 1);
  listeners.devicemotion({ rotationRate: { alpha: 1, beta: 2, gamma: 3 }, accelerationIncludingGravity: { x: 0, y: 0, z: 9.8 }, interval: 16 });
  assert.deepEqual(got[0].rate, [1, 2, 3]); assert.deepEqual(got[0].gravity, [0, 0, 9.8]);
  assert.equal(f.status(), null);                          // another keeper is in use
  origin.keeper = f.keeper({ space: () => null });
  assert.equal(origin.keeper.name, 'fused'); assert.equal(f.status().gravity_sign, -1);
  f.stop(); assert.equal(f.source.subscribers, 0);
  // a browser that does not ask: no tap is waited for
  const env2 = { DeviceMotionEvent: {}, addEventListener() {}, removeEventListener() {} }, taps2 = [];
  offerFuse({ origin, env: env2, doc: { addEventListener: (...a) => taps2.push(a), removeEventListener() {} } });
  assert.equal(taps2.length, 0);
  // the keeper names no model of device, no event and holds no sentence
  const code = (await import('node:fs')).readFileSync(path.join(staticDir, 'origin-fuse.js'), 'utf8');
  assert.doesNotMatch(code, /iOS|iPhone|Android|Quest|Safari|userAgent|[぀-ヿ一-鿿]/);
  // G1: one way — the coming back of F3 and its window for learning are gone, and so is the tilt alone
  assert.doesNotMatch(code, /blend_s|snap_deg|snap_m|learn_min_s|learn_max_s|TILT_ONLY|heading/);
  // R2: how a correction is shown is not the estimate's matter
  assert.doesNotMatch(code, /take_deg|take_m|\bback\b/);
  // B: what is drawn is the estimate — no second World, nothing asked of the page about the showing
  assert.doesNotMatch(code, /\bease|jump_deg|jump_m|near_m|margin_deg|behind_deg|\bwatch\b/);
});

test('L2 in doubt: from half of lever_renew_n pairs kept aside that one other lever explains, that lever is the one in use (swapped); a pair the believed lever explains takes it back; lost in doubt, the other lever is kept', () => {
  const Q = (axis, deg) => { const n = Math.hypot(...axis), a = deg * Math.PI / 360; return [...axis.map((c) => c / n * Math.sin(a)), Math.cos(a)]; };
  const said = (g, l) => turn(g, l).map((c, i) => c - l[i]);
  const l = [0, 0.28, -0.28], turns = [Q([0, 1, 0], 12), Q([1, 0, 0], -8), Q([0.6, 0.8, 0], 15), Q([0, 1, 0], -10), Q([1, 0.2, 0], 9)];
  const learned = () => { const L = leverLearner(); for (let i = 0; i < 40; i++) L.pair(turns[i % 5], said(turns[i % 5], l), 0.07); near(L.lever, l, 0.02); return L; };
  const g2 = Q([0, 1, 0], 15), g3 = Q([1, 0, 0], 12), about = [0, 0, 0];   // pairs of a turn about the camera itself
  let L = learned(); const before = [...L.lever];
  assert.equal(L.pair(g2, about, 0.07), 'off'); assert.deepEqual(L.lever, before); assert.equal(L.swapped, false, 'one pair aside: the lever stays');
  assert.equal(L.pair(g3, about, 0.07), 'off'); assert.ok(Math.hypot(...L.lever) < 0.02, `${L.lever}`); assert.equal(L.swapped, true); assert.equal(L.renewed, 0);
  assert.equal(L.pair(g2, about, 0.07), 'off'); assert.equal(L.swapped, false, 'still the other');
  assert.equal(L.pair(g2, said(g2, l), 0.07), null); near(L.lever, l, 0.02); assert.equal(L.swapped, true, 'the believed lever explains again: back');
  assert.equal(L.pair(g3, said(g3, l), 0.07), null); assert.equal(L.swapped, false);
  // lost in doubt: the other lever is the one kept (no picture will say more)
  L.pair(g2, about, 0.07); L.pair(g3, about, 0.07); L.lost();
  assert.equal(L.renewed, 1); assert.ok(Math.hypot(...L.lever) < 0.02);
  assert.equal(L.pair(g2, said(g2, l), 0.07), 'off', 'the lever believed is now the other');
  // lost with one pair aside: the lever stays
  L = learned(); L.pair(g2, about, 0.07); L.lost();
  near(L.lever, l, 0.02); assert.equal(L.renewed, 0);
  assert.equal(L.pair(g2, about, 0.07), 'off'); assert.equal(L.swapped, false, 'the pairs aside are counted again from the loss');
});

test('L2 seen: the lever in use became another one — the observation is taken whole (the World was carried by the wrong lever), others by the part correct says', () => {
  const calls = [];
  const k = fusedKeeper({ now: () => 0, correct: (d) => { calls.push(d); return 0.4; } });
  assert.equal(typeof k.observe, 'function');
  const src = fusedKeeper.toString();
  assert.match(src, /const k = swapped \? 1 : /, 'the one place the difference is taken');
  assert.match(src, /front\.lost\(\)/, 'lost: the learner is told');
});

test('lost: the camera page neither hides nor fades what it shows (the decision of 2026-12-07)', async () => {
  const code = (await import('node:fs')).readFileSync(path.join(staticDir, 'origin-image.js'), 'utf8');
  assert.doesNotMatch(code, /opacity/);
  assert.match(code, /if \(q !== 'none'\) root\.visible = true;/);
});

test('E1 the sizes are parts of the distance: reject_rel (a step against the distance of the World), lever_off_rel (the point\'s distance); the delay\'s default is 80 ms', () => {
  assert.equal(FUSE_DEFAULTS.delay_ms, 80); assert.equal(FUSE_DEFAULTS.reject_rel, 0.1); assert.equal(FUSE_DEFAULTS.lever_off_rel, 0.03);
  assert.equal('reject_m' in FUSE_DEFAULTS, false); assert.equal('lever_off_m' in FUSE_DEFAULTS, false);
  // the lever: a point gone 0.05 along the turn's axis is a step 1 m away, not 5 m away; lever_off_m, given, is metres
  const Q = (axis, deg) => { const n = Math.hypot(...axis), a = deg * Math.PI / 360; return [...axis.map((c) => c / n * Math.sin(a)), Math.cos(a)]; };
  const g = Q([0, 1, 0], 5);
  assert.equal(leverLearner().pair(g, [0, 0.05, 0], 0.07, 1), 'along');
  assert.equal(leverLearner().pair(g, [0, 0.05, 0], 0.07, 5), null);
  assert.equal(leverLearner().pair(g, [0, 0.05, 0], 0.07), 'along', 'no distance: as 1 m');
  assert.equal(leverLearner({ ...FUSE_DEFAULTS, lever_off_m: 0.1 }).pair(g, [0, 0.05, 0], 0.07, 1), null);
  // judged: the same step is refused near and taken far
  const stepped = (scale) => {
    const r = rig(), k = fusedKeeper({ fuse: NOW, now: () => r.t });
    k.start(new THREE.Object3D()); r.run(k, 1); k.observe(r.obs()); r.run(k, 0.05);
    const o = r.obs(), d = Math.hypot(...o.point), s = scale * d;
    k.observe({ ...o, point: o.point.map((c, i) => c + s * o.right[i]) });
    return k.status().rejected;
  };
  assert.equal(stepped(0.15), 1, 'a step of 0.15 of the distance is refused');
  assert.equal(stepped(0.05), 0, 'one of 0.05 is taken');
});
