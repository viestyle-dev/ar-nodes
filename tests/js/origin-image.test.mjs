// Run: node --test tests/js/origin-image.test.mjs   (Node 22; no browser, no camera)
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const staticDir = path.join(repo, 'ar_nodes/static');
const imp = (f) => import(pathToFileURL(path.join(staticDir, f)).href);
const { referenceFromTarget, targetFromReference, cameraFovDeg, fixMindarFov, focalPx, fovFromProjection, MINDAR_VFOV_DEG } = await imp('origin-image-math.js');
const { worldFromReference, expectedUp, refCorners } = await imp('origin-space.js');
const { imageSupport, imageFinder, sayWhy, wordsOf, IMAGE_FINDER, IMAGE_TEXT, CAMERA_ASK, CAMERA_PLAIN, cameraConstraints, openCamera, cameraGot } = await imp('origin-image.js');
const { Origin, registerFinder } = await imp('origin.js');

const S = 0.16, DIMS = [800, 800];
// one flat square row whose point (the middle of its bottom edge) is at World (0, 0, 0.08): the World's origin is the
// square's centre, the World of before `space`; and a wide upright one, the second picture of the same data
const FLAT = { id: 'small-flat', image: { data: 'x.mind', target: 0 }, width_m: S, aspect: 1, height_m: S, placement: 'floor', in_world: { position: [0, 0, 0.08], yaw_deg: 0 }, world_scale: 1 };
const WIDE = { id: 'wide-upright', image: { data: 'x.mind', target: 1 }, width_m: 4, aspect: 0.5625, height_m: 2.25, placement: 'wall', in_world: { position: [0, 0, 0], yaw_deg: 0 }, world_scale: 8 };
const SPACE = { version: 2, refs: [FLAT], camera_vfov_deg: 60 };
const near = (a, b, eps = 1e-9) => { assert.equal(a.length, b.length); a.forEach((v, i) => assert.ok(Math.abs(v - b[i]) <= eps, `[${a}] is not [${b}]`)); };
const norm = (q) => { const n = Math.hypot(...q); return q.map((v) => v / n); };
const sameSign = (q, ref) => (q[0] * ref[0] + q[1] * ref[1] + q[2] * ref[2] + q[3] * ref[3] < 0 ? q.map((v) => -v) : q);
const at = (pose, p) => [0, 1, 2].map((i) => pose.position[i] + pose.scale * (pose.x[i] * p[0] + pose.y[i] * p[1] + pose.z[i] * p[2]));
const settle = () => new Promise((r) => setTimeout(r, 0));
const vec = (v) => ({ v, fromArray(a) { this.v = [...a]; return this; }, toArray() { return [...this.v]; }, setScalar(s) { this.v = this.v.map(() => s); } });
const fakeRoot = () => ({ position: vec([0, 0, 0]), quaternion: vec([0, 0, 0, 1]), scale: vec([1, 1, 1]), updateMatrixWorld() {} });
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const turn = (q, v) => { const u = [q[0], q[1], q[2]], t = cross(u, v).map((c) => 2 * c), s = cross(u, t); return [v[0] + q[3] * t[0] + s[0], v[1] + q[3] * t[1] + s[1], v[2] + q[3] * t[2] + s[2]]; };
// what MindAR reports for a flat reference whose World (its origin `back` metres behind the bottom edge's middle, Y
// out of its face, Z towards its bottom edge) is at position p with quaternion q in the camera's space
const seenFlat = (p, q, dims, width, back) => targetFromReference({ point: p.map((v, i) => v + turn(q, [0, 0, 1])[i] * back), right: turn(q, [1, 0, 0]), up: turn(q, [0, 0, -1]) }, dims, width);
// the finder's rule without a sensor: up from the row's placement
const world = (m, dims, ref, up) => { const r = referenceFromTarget(m, dims, ref.width_m); return r && worldFromReference({ point: r.point, right: r.right, up: up ?? expectedUp(ref.placement, r.right, r.up) }, ref); };
// The formula of before `space` (81d40fe, origin-image-math.js): the centre of the picture, Y out of the paper.
// Kept here only to show that today's space gives the same World.
const before = (m, [w, h], size) => {
  const n = Math.hypot(m[0], m[1], m[2]), right = [m[0] / n, m[1] / n, m[2] / n];
  const d = m[4] * right[0] + m[5] * right[1] + m[6] * right[2], u = [m[4] - d * right[0], m[5] - d * right[1], m[6] - d * right[2]];
  const un = Math.hypot(...u), up = u.map((c) => c / un), k = size / w;
  return { position: [0, 1, 2].map((i) => (m[12 + i] + m[i] * w / 2 + m[4 + i] * h / 2) * k), x: right, y: cross(right, up), z: up.map((c) => -c) };
};

test('looking straight down at the flat reference: +X is right, +Y comes to the camera, +Z goes to the bottom edge', () => {
  // MindAR: column 0 the image's right, column 1 its up, column 2 out of the paper, column 3 the bottom-left corner (pixels)
  const px = DIMS[0] / S, m = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -400, -400, -0.5 * px, 1];
  const r = referenceFromTarget(m, DIMS, S);
  near(r.point, [0, -0.08, -0.5]); near(r.right, [1, 0, 0]); near(r.up, [0, 1, 0]); near(r.out, [0, 0, 1]); // the middle of the bottom edge
  const pose = world(m, DIMS, FLAT);
  near(pose.position, [0, 0, -0.5]); assert.equal(pose.scale, 1);
  near(pose.x, [1, 0, 0]); near(pose.y, [0, 0, 1]); near(pose.z, [0, -1, 0]);
  near(pose.quaternion, [Math.SQRT1_2, 0, 0, Math.SQRT1_2]); // +90 degrees about X
  const c = refCorners(FLAT); // the corners the two-point finder takes: A bottom-left, B bottom-right
  near(at(pose, c.bl), [-0.08, -0.08, -0.5]); near(at(pose, c.br), [0.08, -0.08, -0.5]);
});

test("today's space (one flat row, its point at World (0, 0, 0.08)): the World is the one of before, for any pose and a matrix that is not quite a rotation", () => {
  for (const [q, p] of [[norm([0.3, -0.5, 0.2, 0.79]), [0.12, -0.05, -0.7]], [norm([0.6, 0.1, -0.2, 0.76]), [0.05, -0.1, -0.6]], [norm([-0.2, 0.7, 0.4, 0.3]), [-0.3, 0.2, -1.4]]]) {
    const m = seenFlat(p, q, DIMS, S, 0.08);
    const pose = world(m, DIMS, FLAT), old = before(m, DIMS, S);
    near(pose.position, p, 1e-12); near(sameSign(pose.quaternion, q), q, 1e-12);   // the pose it was put at
    near(pose.position, old.position, 1e-12); near(pose.x, old.x, 1e-12); near(pose.y, old.y, 1e-12); near(pose.z, old.z, 1e-12);
    m[4] += 0.01; m[1] -= 0.004; // what a filter on each element leaves
    const rough = world(m, DIMS, FLAT), oldRough = before(m, DIMS, S);
    assert.ok(Math.abs(Math.hypot(...rough.quaternion) - 1) < 1e-12);
    for (const [u, v] of [[rough.x, rough.y], [rough.y, rough.z], [rough.z, rough.x]]) assert.ok(Math.abs(u[0] * v[0] + u[1] * v[1] + u[2] * v[2]) < 1e-12);
    near(sameSign(rough.quaternion, q), q, 0.02); near(rough.position, p, 0.01);
    near(rough.x, oldRough.x, 1e-12); near(rough.y, oldRough.y, 1e-12);
    near(rough.position, oldRough.position, 2e-3); // before, the centre went along the unfiltered up column; now along the squared axes
  }
  // a picture that is not square: its height comes from the row (the point is on the bottom edge; no height is used to find it)
  const tall = { ...FLAT, aspect: 0.75, height_m: 0.12, in_world: { position: [0, 0, 0.06], yaw_deg: 0 } }, dims = [640, 480];
  const q = norm([0.3, -0.5, 0.2, 0.79]), p = [0.12, -0.05, -0.7], m = seenFlat(p, q, dims, S, 0.06);
  near(world(m, dims, tall).position, p, 1e-12); near(world(m, dims, tall).position, before(m, dims, S).position, 1e-12);
});

test('which way is up: gravity when the device knows it, else the tilt the reference should have by its placement', () => {
  const right = [1, 0, 0], up = [0, 1, 0]; // seen straight on: the image's right and up are the camera's
  near(expectedUp('floor', right, up), [0, 0, 1]); near(expectedUp('wall', right, up), [0, 1, 0]); near(expectedUp('ceiling', right, up), [0, 0, -1]);
  assert.equal(expectedUp('table', right, up), null);
  const m = targetFromReference({ point: [0, 0, -3], right, up }, [1280, 720], 4);
  // upright, no sensor: Y is the picture's up, Z comes out of its face, 1 World unit is 8 m
  const w = world(m, [1280, 720], WIDE);
  near(w.y, [0, 1, 0]); near(w.z, [0, 0, 1]); near(w.position, [0, 0, -3]); assert.equal(w.scale, 8);
  near(at(w, [0.25, 0.1, 0]), [2, 0.8, -3]);
  // with gravity (the picture hangs 10 degrees turned in its plane): Y is gravity's up, X the right made level
  const g = [Math.sin(Math.PI / 18), Math.cos(Math.PI / 18), 0];
  const t = world(m, [1280, 720], WIDE, g);
  near(t.y, g); near(t.x, [g[1], -g[0], 0]); near(t.position, [0, 0, -3]);
  // gravity equal to the expected tilt gives the same World; a right that points along gravity gives none
  near(world(m, [1280, 720], WIDE, [0, 2, 0]).quaternion, w.quaternion);
  assert.equal(world(m, [1280, 720], WIDE, [1, 0, 0]), null);
});

test('no pose from nothing', () => {
  const m = seenFlat([0, 0, -1], [0, 0, 0, 1], DIMS, S, 0.08);
  assert.equal(referenceFromTarget(null, DIMS, S), null);
  assert.equal(referenceFromTarget(new Array(16).fill(0), DIMS, S), null);
  assert.equal(referenceFromTarget(m, DIMS, 0), null);
  assert.equal(referenceFromTarget(m, undefined, S), null);
  assert.equal(world(m, DIMS, { ...FLAT, world_scale: 0 }), null);
});

test('the field of view follows how the picture covers the view', () => {
  const p5 = 1 / Math.tan(Math.PI / 8); // MindAR takes the picture's vertical field of view as 45 degrees
  assert.ok(Math.abs(cameraFovDeg(p5, [640, 480], [640, 480]) - 45) < 1e-9);
  assert.ok(Math.abs(cameraFovDeg(p5, [480, 640], [390, 844]) - 45) < 1e-9);        // cut at the sides only
  assert.ok(Math.abs(cameraFovDeg(p5, [640, 480], [844, 390]) - 28.63) < 0.01);     // cut above and below
});

test('where a camera cannot be asked for, the reason is told', () => {
  const cam = { mediaDevices: { getUserMedia() {} } };
  const r = (env) => { const s = imageSupport(env); return [s.ok, s.reason]; };
  assert.deepEqual(r({ isSecureContext: false, navigator: cam }), [false, 'insecure']);
  assert.deepEqual(r({ isSecureContext: true, navigator: {} }), [false, 'no-camera-api']);
  assert.deepEqual(r({ isSecureContext: true, navigator: cam }), [true, '']);
  // the finder says it with a key; the words are the page's table, and without one the key itself is shown
  const key = imageSupport({ isSecureContext: false }).key;
  assert.equal(key, 'camera.insecure'); assert.ok(IMAGE_TEXT.includes(key));
  assert.equal(wordsOf({ 'camera.insecure': 'needs https' })(key), 'needs https');
  assert.equal(wordsOf()(key), 'camera.insecure'); assert.equal(wordsOf({})(key), 'camera.insecure');
  assert.equal(wordsOf({ 'origin.fixed': '{why}; fixed' })('origin.fixed', { why: 'no camera' }), 'no camera; fixed');
});

test('the finder: the root stays until the marker is seen, keeps the pose before while it is lost, and lets the camera go', async () => {
  const made = [], states = [], track = { stopped: false, stop() { this.stopped = true; } };
  class Controller {
    constructor(o) { this.o = o; made.push(this); }
    async addImageTargets(url) { this.url = url; return { dimensions: [DIMS, [1280, 720]] }; }
    async dummyRun() {}
    processVideo() { this.running = true; }
    stopProcessVideo() { this.running = false; }
  }
  const video = { videoWidth: 640, videoHeight: 480, removed: false, remove() { this.removed = true; } };
  const root = fakeRoot(), origin = new Origin(root);
  registerFinder(IMAGE_FINDER, imageFinder);
  await origin.use('fixed');
  let space = SPACE;
  const finder = await origin.use(IMAGE_FINDER, { space: () => space, loadMindAR: async () => ({ Controller }),
    getStream: async () => ({ getTracks: () => [track] }), makeVideo: async () => video, onState: (s) => states.push(s) });
  const c = made[0];
  assert.deepEqual([c.o.inputWidth, c.o.inputHeight, c.url, c.running], [640, 480, 'x.mind', true]);
  // MindAR draws its input at the element's width / height attributes: the finder sets them to the picture's size
  assert.deepEqual([video.width, video.height], [640, 480]);
  assert.equal(origin.update(), false); near(root.position.toArray(), [0, 0, 0]);          // not seen yet: the fixed pose stays
  const p = [0.05, -0.1, -0.6], q = norm([0.6, 0.1, -0.2, 0.76]);
  c.o.onUpdate({ type: 'updateMatrix', targetIndex: 0, worldMatrix: seenFlat(p, q, DIMS, S, 0.08) });
  assert.equal(origin.update(), true); near(root.position.toArray(), p, 1e-12); near(sameSign(root.quaternion.toArray(), q), q, 1e-12);
  assert.equal(finder.ref, FLAT); near(root.scale.toArray(), [1, 1, 1]);
  // two rows: the picture found (its number in the data) chooses the row — its width, its place, its scale
  space = { ...SPACE, refs: [FLAT, WIDE] };
  const far = targetFromReference({ point: [0.5, 0.2, -6], right: [1, 0, 0], up: [0, 1, 0] }, [1280, 720], 4);
  c.o.onUpdate({ type: 'updateMatrix', targetIndex: 1, worldMatrix: far });
  assert.equal(origin.update(), true); assert.equal(finder.ref, WIDE); near(root.scale.toArray(), [8, 8, 8]); near(root.position.toArray(), [0.5, 0.2, -6], 1e-12);
  c.o.onUpdate({ type: 'updateMatrix', targetIndex: 0, worldMatrix: null });               // the other picture is not the one seen
  assert.equal(origin.update(), true);
  space = SPACE;                                                                           // a picture the space has no row for: not a reference
  assert.equal(origin.update(), false); near(root.position.toArray(), [0.5, 0.2, -6], 1e-12);
  c.o.onUpdate({ type: 'updateMatrix', targetIndex: 0, worldMatrix: seenFlat(p, q, DIMS, S, 0.08) });
  assert.equal(origin.update(), true); assert.equal(finder.ref, FLAT); near(root.scale.toArray(), [1, 1, 1]);
  c.o.onUpdate({ type: 'updateMatrix', targetIndex: 0, worldMatrix: null });
  assert.equal(origin.update(), false); assert.equal(origin.tracked, false); near(root.position.toArray(), p, 1e-12); // lost: the pose before
  video.videoWidth = 480; video.videoHeight = 640;                                           // the device is turned
  origin.update(); await settle();   // (the keeper still holds the pose seen: the quality is the keeper's, not the finder's)
  assert.equal(made.length, 2); assert.equal(made[0].running, false); assert.deepEqual([made[1].o.inputWidth, made[1].running], [480, true]);
  assert.deepEqual([video.width, video.height], [480, 640]);
  c.o.onUpdate({ type: 'updateMatrix', targetIndex: 0, worldMatrix: seenFlat([9, 9, 9], q, DIMS, S, 0.08) }); // the old one is not heard
  assert.equal(origin.update(), false); near(root.position.toArray(), p, 1e-12);
  // the space names other tracking data now: the finder reads it (a Controller again)
  space = { ...SPACE, refs: [{ ...FLAT, image: { data: 'y.mind', target: 0 } }] };
  origin.update(); await settle();   // (the keeper still holds the pose seen: the quality is the keeper's, not the finder's)
  assert.equal(made.length, 3); assert.deepEqual([made[1].running, made[2].url, made[2].running], [false, 'y.mind', true]);
  await origin.use('fixed');
  assert.deepEqual([track.stopped, video.removed, made[2].running], [true, true, false]);
  assert.deepEqual(states, ['starting', 'looking', 'tracked', 'lost', 'tracked', 'lost', 'looking', 'lost', 'looking', 'idle']);
  near(root.position.toArray(), [0, 0, 0]);
  // the page gives the space (it names the tracking data): without one, or with no row that has data, the finder stops before reading any data
  const bare = new Origin(fakeRoot()); registerFinder(IMAGE_FINDER, imageFinder); await bare.use('fixed');
  for (const space of [undefined, () => null, () => ({ version: 2, refs: [{ ...FLAT, image: undefined }] })]) await assert.rejects(bare.use(IMAGE_FINDER, { space, loadMindAR: async () => ({ Controller }),
    getStream: async () => ({ getTracks: () => [] }), makeVideo: async () => ({ ...video, remove() {} }) }), /needs a space/);
  assert.equal(made.at(-1).url, undefined, 'no data was read');
  // the finder's file: MindAR is asked for only inside it, nothing comes from outside, MindAR's files are in static/;
  // the plugin has no marker of its own (the page brings its marker's picture and tracking data)
  const finderSrc = fs.readFileSync(path.join(staticDir, 'origin-image.js'), 'utf8');
  assert.match(finderSrc, /loadMindAR = \(\) => import\(MINDAR\)/);
  for (const f of ['origin-image.js', 'origin-image-math.js']) assert.ok(!/https?:\/\//.test(fs.readFileSync(path.join(staticDir, f), 'utf8')), `${f}: no outside address`);
  for (const f of ['vendor/mind-ar-1.2.5/mindar-image.prod.js', 'vendor/mind-ar-1.2.5/controller-mGt1s8dJ.js', 'vendor/mind-ar-1.2.5/ui-fBadYuor.js', 'vendor/mind-ar-1.2.5/LICENSE']) assert.ok(fs.existsSync(path.join(staticDir, f)), f);
  assert.ok(!fs.existsSync(path.join(staticDir, 'marker')), 'no marker in the plugin');
  assert.ok(!/MARKER_MIND|marker\/|\.mind/.test(finderSrc), 'no default marker in the finder');
});

test('the camera is not allowed: starting fails with the reason, and the fixed origin comes back', async () => {
  const root = fakeRoot(), origin = new Origin(root);
  await origin.use('fixed');
  const denied = Object.assign(new Error('denied'), { name: 'NotAllowedError' });
  await assert.rejects(origin.use(IMAGE_FINDER, { loadMindAR: async () => ({}), getStream: () => Promise.reject(denied), makeVideo: async () => ({}) }), /denied/);
  assert.equal(origin.update(), false); near(root.position.toArray(), [0, 0, 0]);
  await origin.use('fixed');
  assert.equal(origin.update(), true); assert.equal(origin.finder.name, 'fixed');
  const text = { 'camera.denied': 'not allowed', 'camera.not-found': 'not found', 'camera.failed-why': 'did not start ({why})' };
  assert.equal(sayWhy(denied, text), 'not allowed'); assert.equal(sayWhy({ name: 'NotFoundError' }, text), 'not found');
  assert.equal(sayWhy({ name: 'TypeError' }, text), 'did not start (TypeError)');
  assert.equal(sayWhy(denied), 'camera.denied'); assert.equal(sayWhy(new Error('x')), 'camera.failed-why');
});

test("MindAR's Worker cannot run: the finder says 'broken', the page's words say why, and nothing waits silently", async () => {
  const made = [], states = [];
  class Controller {
    constructor(o) { this.o = o; made.push(this); this.worker = new EventTarget(); }
    async addImageTargets() { return { dimensions: [DIMS] }; }
    async dummyRun() {}
    processVideo() {} stopProcessVideo() {}
  }
  const errors = [];
  const origin = new Origin(fakeRoot()); registerFinder(IMAGE_FINDER, imageFinder); await origin.use('fixed');
  const k = await origin.use(IMAGE_FINDER, { space: () => SPACE, loadMindAR: async () => ({ Controller }),
    getStream: async () => ({ getTracks: () => [] }), makeVideo: async () => ({ videoWidth: 640, videoHeight: 480, remove() {} }),
    onState: (s) => states.push(s), onError: (e) => errors.push(e) });
  made[0].o.onUpdate({ type: 'processDone' }); made[0].o.onUpdate({ type: 'processDone' });
  assert.deepEqual([k.frames, k.found], [2, 0]);                                     // the detail's numbers
  made[0].worker.dispatchEvent(Object.assign(new Event('error'), { message: 'blocked by CSP' }));
  assert.equal(k.state, 'broken'); assert.equal(k.why, 'blocked by CSP'); assert.equal(origin.update(), false);
  assert.equal(errors[0].name, 'WorkerError');
  assert.equal(sayWhy(errors[0], { 'camera.worker': 'the worker cannot run' }), 'the worker cannot run');
  assert.deepEqual(states, ['starting', 'looking', 'broken']);
  for (const key of ['camera.worker', 'camera.detail']) assert.ok(IMAGE_TEXT.includes(key), key);
  // a Worker that throws when made (Controller's constructor): starting fails with WorkerError
  class Throws { constructor() { throw Object.assign(new Error('no'), { name: 'SecurityError' }); } }
  await assert.rejects(origin.use(IMAGE_FINDER, { space: () => SPACE, loadMindAR: async () => ({ Controller: Throws }),
    getStream: async () => ({ getTracks: () => [] }), makeVideo: async () => ({ videoWidth: 640, videoHeight: 480, remove() {} }) }), (e) => e.name === 'WorkerError');
});

// A Controller of MindAR's shape (its constructor's numbers: controller-mGt1s8dJ.js:55189-55200) that records when the
// targets were added, so a test sees the field of view was given before the Worker got projectionTransform.
function mindarLike(made) {
  return class Controller {
    constructor(o) {
      this.o = o; this.inputWidth = o.inputWidth; this.inputHeight = o.inputHeight; made.push(this);
      const p = focalPx(o.inputHeight, 45);
      this.projectionTransform = [[p, 0, o.inputWidth / 2], [0, p, o.inputHeight / 2], [0, 0, 1]];
      this.projectionMatrix = this._glProjectionMatrix({ projectionTransform: this.projectionTransform, width: o.inputWidth, height: o.inputHeight, near: 10, far: 1e5 });
    }
    _glProjectionMatrix({ projectionTransform: t, width, height, near, far }) {   // MindAR's (controller-mGt1s8dJ.js:55369)
      const m = new Array(16).fill(0);
      m[0] = 2 * t[0][0] / width; m[5] = 2 * t[1][1] / height; m[8] = -(2 * t[0][2] / width - 1); m[9] = 2 * t[1][2] / height - 1;
      m[10] = -(far + near) / (far - near); m[11] = -1; m[14] = -(2 * far * near) / (far - near);
      return m;
    }
    getProjectionMatrix() { return this.projectionMatrix; }
    async addImageTargets(url) { this.url = url; this.focalAtAdd = this.projectionTransform[1][1]; return { dimensions: [DIMS, [1280, 720]] }; }
    async dummyRun() {}
    processVideo() { this.running = true; }
    stopProcessVideo() { this.running = false; }
  };
}

test("the field of view given to MindAR: the matching and the drawing take one value, and a wrong one is not taken", () => {
  const made = [], C = mindarLike(made), c = new C({ inputWidth: 640, inputHeight: 480 });
  assert.ok(Math.abs(fovFromProjection(c.getProjectionMatrix()) - 45) < 1e-9);               // MindAR's own
  assert.equal(fixMindarFov(c, 60), 60);
  assert.ok(Math.abs(c.projectionTransform[1][1] - 240 / Math.tan(Math.PI / 6)) < 1e-9);    // f = (h/2) / tan(30deg)
  assert.equal(c.projectionTransform[0][0], c.projectionTransform[1][1]);
  assert.ok(Math.abs(fovFromProjection(c.getProjectionMatrix()) - 60) < 1e-9);               // the drawing side follows
  assert.ok(Math.abs(cameraFovDeg(c.getProjectionMatrix()[5], [640, 480], [640, 480]) - 60) < 1e-9);
  for (const bad of [undefined, null, 0, -10, 180, NaN, '60']) {
    const d = new C({ inputWidth: 640, inputHeight: 480 }), f = d.projectionTransform[1][1];
    assert.equal(fixMindarFov(d, bad), MINDAR_VFOV_DEG); assert.equal(d.projectionTransform[1][1], f, `${bad}: nothing changed`);
  }
  assert.equal(fixMindarFov({ inputHeight: 480 }, 60), MINDAR_VFOV_DEG);                     // not of MindAR's shape: left alone
  // the same picture (a flat reference seen 0.6 m ahead) with another field of view puts the reference elsewhere:
  // MindAR finds the picture in pixels, and the focal length turns pixels into a distance
  const px = (fov) => focalPx(480, fov);
  assert.ok(Math.abs(px(45) / px(65) - 1.54) < 0.01);                                       // design: 65deg read as 45deg -> 1.54x as far
});

test("the finder's field of view: the page's value, else the space's camera_vfov_deg, else MindAR's own; a changed value makes a Controller again", async () => {
  const made = [], states = [], Controller = mindarLike(made);
  const video = { videoWidth: 640, videoHeight: 480, remove() {} };
  const root = fakeRoot(), origin = new Origin(root);
  registerFinder(IMAGE_FINDER, imageFinder);
  await origin.use('fixed');
  const fovOf = (c) => fovFromProjection(c.getProjectionMatrix());
  const focal = (deg) => focalPx(480, deg);
  let space = SPACE, own = null;
  const finder = await origin.use(IMAGE_FINDER, { space: () => space, vfov: () => own, loadMindAR: async () => ({ Controller }),
    getStream: async () => ({ getTracks: () => [] }), makeVideo: async () => video, onState: (s) => states.push(s) });
  // the space's value (60), given before the targets were added
  assert.equal(finder.vfovDeg, 60); assert.ok(Math.abs(fovOf(made[0]) - 60) < 1e-9);
  assert.ok(Math.abs(made[0].focalAtAdd - focal(60)) < 1e-9);
  // the same picture seen with this value: the World where MindAR's matrix says
  const p = [0.05, -0.1, -0.6], q = norm([0.6, 0.1, -0.2, 0.76]);
  made[0].o.onUpdate({ type: 'updateMatrix', targetIndex: 0, worldMatrix: seenFlat(p, q, DIMS, S, 0.08) });
  assert.equal(origin.update(), true);
  // the space comes again with another value: a Controller again with it (the old one stops); the pose before stays
  space = { ...SPACE, camera_vfov_deg: 70 };
  origin.update(); await settle();   // (the keeper still holds the pose seen: the quality is the keeper's, not the finder's)
  assert.equal(made.length, 2); assert.equal(made[0].running, false); assert.equal(made[1].running, true);
  assert.equal(finder.vfovDeg, 70); assert.ok(Math.abs(made[1].focalAtAdd - focal(70)) < 1e-9); assert.ok(Math.abs(fovOf(made[1]) - 70) < 1e-9);
  near(root.position.toArray(), p, 1e-12);
  assert.equal(origin.update(), false); assert.equal(made.length, 2, 'the same value: no Controller again');
  // the page's value (this device's own) is taken over the space's
  own = 66;
  origin.update(); await settle();   // (the keeper still holds the pose seen: the quality is the keeper's, not the finder's)
  assert.equal(made.length, 3); assert.equal(finder.vfovDeg, 66); assert.ok(Math.abs(made[2].focalAtAdd - focal(66)) < 1e-9);
  // no value from the page or the space: MindAR's own 45 stays (the finder has no number of its own)
  own = null; space = { version: 2, refs: [FLAT] };
  origin.update(); await settle();   // (the keeper still holds the pose seen: the quality is the keeper's, not the finder's)
  assert.equal(made.length, 4); assert.equal(finder.vfovDeg, MINDAR_VFOV_DEG); assert.ok(Math.abs(fovOf(made[3]) - 45) < 1e-9);
  // a value out of range in the space is not taken either
  space = { ...SPACE, camera_vfov_deg: 200 };
  assert.equal(origin.update(), false); assert.equal(made.length, 4);
  // every new Controller says 'looking' (the page fits its drawing camera then), even when it was already looking
  assert.equal(states.filter((s) => s === 'looking').length, 4);
  // the projection the page draws with follows: 70deg vs 45deg for the same view
  assert.ok(Math.abs(cameraFovDeg(made[1].getProjectionMatrix()[5], [640, 480], [640, 480]) - 70) < 1e-9);
  await origin.use('fixed');
  // the finder's file holds no field of view of its own: the value comes from the page or the space
  const finderSrc = fs.readFileSync(path.join(staticDir, 'origin-image.js'), 'utf8');
  assert.ok(!/\b(45|60|65|70)\b/.test(finderSrc.replace(/^\s*\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '')), 'no field of view written in the finder');
});

// U2: the size asked for. A Controller that only starts, and a camera that records what it was asked and answers with settings.
class Starts { constructor(o) { this.o = o; } async addImageTargets() { return { dimensions: [DIMS] }; } async dummyRun() {} processVideo() {} stopProcessVideo() {} }
const streamOf = (settings, stopped = []) => ({ getTracks: () => [{ stop: () => stopped.push(settings) }], getVideoTracks: () => [{ getSettings: () => settings }] });

test('the size asked for: the finder\'s own (1280x720@30, ideal) or the page\'s reaches getUserMedia, and what the device gave is kept', async () => {
  assert.deepEqual(cameraConstraints(), { facingMode: 'environment', width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 } });
  assert.deepEqual(CAMERA_ASK, { width: 1280, height: 720, fps: 30 });
  assert.deepEqual(cameraConstraints({ width: 1920, height: 1080, fps: 0 }), { facingMode: 'environment', width: { ideal: 1920 }, height: { ideal: 1080 } });
  assert.deepEqual(cameraConstraints({}), CAMERA_PLAIN);                          // nothing named: the plain ask
  assert.equal(cameraGot({ getVideoTracks: () => [] }), null);
  const origin = new Origin(fakeRoot()); registerFinder(IMAGE_FINDER, imageFinder); await origin.use('fixed');
  for (const [capture, want] of [[undefined, cameraConstraints(CAMERA_ASK)], [{ width: 1920, height: 1080, fps: 24 }, { facingMode: 'environment', width: { ideal: 1920 }, height: { ideal: 1080 }, frameRate: { ideal: 24 } }]]) {
    const asked = [];
    let sync = true;
    const p = origin.use(IMAGE_FINDER, { space: () => SPACE, capture, loadMindAR: async () => ({ Controller: Starts }),
      getStream: (c) => { asked.push({ c, sync }); return Promise.resolve(streamOf({ width: 1280, height: 720, frameRate: 29.97 })); },
      makeVideo: async () => ({ videoWidth: 1280, videoHeight: 720, remove() {} }) });
    sync = false;
    const k = await p;
    assert.deepEqual(asked, [{ c: { audio: false, video: want }, sync: true }]);   // once, inside the tap (nothing awaited before)
    assert.deepEqual([k.asked, k.got, k.fellBack, k.state], [want, { width: 1280, height: 720, fps: 30 }, null, 'looking']);
  }
});

test('a device that refuses the size: asked again the way before and the finder goes on; other refusals are not asked again', async () => {
  const asked = [], errors = [];
  const refuse = (name) => Object.assign(new Error(name), { name });
  const getStream = (c) => { asked.push(c.video); return c.video.width ? Promise.reject(refuse('OverconstrainedError')) : Promise.resolve(streamOf({ width: 640, height: 480, frameRate: 30 })); };
  const o = await openCamera(getStream, cameraConstraints());
  assert.deepEqual([o.asked, o.fellBack, asked.length], [CAMERA_PLAIN, 'OverconstrainedError', 2]);
  const origin = new Origin(fakeRoot()); registerFinder(IMAGE_FINDER, imageFinder); await origin.use('fixed');
  asked.length = 0;
  const k = await origin.use(IMAGE_FINDER, { space: () => SPACE, loadMindAR: async () => ({ Controller: Starts }), getStream,
    makeVideo: async () => ({ videoWidth: 640, videoHeight: 480, remove() {} }), onError: (e) => errors.push(e) });
  assert.deepEqual(asked, [cameraConstraints(), CAMERA_PLAIN]);
  assert.deepEqual([k.state, k.asked, k.fellBack, k.got, k.input], ['looking', CAMERA_PLAIN, 'OverconstrainedError', { width: 640, height: 480, fps: 30 }, [640, 480]]);
  assert.match(String(errors[0]?.message), /refused the size/);
  // a getUserMedia that throws a TypeError for the constraints (an old browser) is asked again too
  const thrown = [];
  const o2 = await openCamera((c) => { thrown.push(c); if (c.video.width) throw new TypeError('bad constraints'); return streamOf({ width: 640, height: 480 }); }, cameraConstraints());
  assert.deepEqual([o2.fellBack, thrown.length], ['TypeError', 2]);
  // not allowed, no camera: no second ask, the finder fails as before (the page says why and stays 'fixed')
  for (const name of ['NotAllowedError', 'NotFoundError']) {
    const calls = [];
    await assert.rejects(origin.use(IMAGE_FINDER, { space: () => SPACE, loadMindAR: async () => ({ Controller: Starts }),
      getStream: (c) => { calls.push(c); return Promise.reject(refuse(name)); }, makeVideo: async () => ({}) }), (e) => e.name === name);
    assert.equal(calls.length, 1, name);
  }
  // refused twice: the second refusal is what the page is told
  await assert.rejects(openCamera(() => Promise.reject(refuse('OverconstrainedError')), cameraConstraints()), (e) => e.name === 'OverconstrainedError');
});
