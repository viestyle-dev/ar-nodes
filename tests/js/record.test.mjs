// Run: node --test tests/js/record.test.mjs   (Node 22; no browser, no camera, no sensors)
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const staticDir = path.join(repo, 'ar_nodes/static');
const imp = (f) => import(pathToFileURL(path.join(staticDir, f)).href);
const { motionSource } = await imp('motion.js');
const { recorder, offerRecord, watchFrames, RECORD_COLUMNS, RECORD_VERSION, RECORD_FORMAT, RECORD_TEXT } = await imp('record.js');
const { targetFromReference } = await imp('origin-image-math.js');
const { imageFinder, IMAGE_FINDER } = await imp('origin-image.js');
const { Origin, registerFinder } = await imp('origin.js');

const S = 0.16, DIMS = [800, 800];
const FLAT = { id: 'small-flat', image: { data: 'x.mind', target: 0 }, width_m: S, aspect: 1, height_m: S, placement: 'floor', in_world: { position: [0, 0, 0.08], yaw_deg: 0 }, world_scale: 1 };
const SPACE = { version: 2, refs: [FLAT], camera_vfov_deg: 60 };
const SEEN = { point: [0.02, -0.1, -0.6], right: [1, 0, 0], up: [0, 0.6, -0.8] };   // the reference in the camera's space
const MATRIX = targetFromReference(SEEN, DIMS, S);
const near = (a, b, eps = 1e-6) => a.forEach((v, i) => assert.ok(Math.abs(v - b[i]) <= eps, `[${a}] is not [${b}]`));
const vec = (v) => ({ v, fromArray(a) { this.v = [...a]; return this; }, toArray() { return [...this.v]; }, setScalar(s) { this.v = this.v.map(() => s); } });
const fakeRoot = () => ({ position: vec([0, 0, 0]), quaternion: vec([0, 0, 0, 1]), scale: vec([1, 1, 1]), updateMatrixWorld() {} });

/** A finder with a fake MindAR; -> { finder, origin, root, c (the Controller), states }. */
async function finderWith(extra = {}) {
  const made = [], states = [];
  class Controller {
    constructor(o) { this.o = o; made.push(this); }
    async addImageTargets() { return { dimensions: [DIMS] }; }
    async dummyRun() {}
    processVideo() {}
    stopProcessVideo() {}
  }
  const root = fakeRoot(), origin = new Origin(root);
  if (extra.onObserve) origin.onObserve(extra.onObserve);   // the one port of the observations
  registerFinder(IMAGE_FINDER, imageFinder);
  await origin.use('fixed');
  const finder = await origin.use(IMAGE_FINDER, { space: () => SPACE, loadMindAR: async () => ({ Controller }),
    getStream: async () => ({ getTracks: () => [] }), makeVideo: async () => ({ videoWidth: 640, videoHeight: 480, remove() {} }),
    onState: (s) => states.push(s), ...extra });
  return { finder, origin, root, c: made[0], states };
}

/** A clock the test moves. */
const clock = () => { let t = 1000; const now = () => t; now.go = (ms) => { t += ms; }; return now; };
// a sample of motion.js (rate about the device's X, Y, Z = alpha, beta, gamma), and the browser's event it comes from
const motionEvent = (w, g, interval = 16) => ({ rate: [w[0], w[1], w[2]], gravity: g, interval });
const rawEvent = (w, g, interval = 16) => ({ rotationRate: { alpha: w[0], beta: w[1], gamma: w[2] }, accelerationIncludingGravity: { x: g[0], y: g[1], z: g[2] }, interval });

test('the form: observations, turning rates and gravity in the order of their times, each row as its columns say', async () => {
  const now = clock(), rec = recorder({ now });
  const { c } = await finderWith({ onObserve: (o) => rec.observe(o) });
  rec.start({ page: 'test' });
  now.go(10); c.o.onUpdate({ type: 'updateMatrix', targetIndex: 0, worldMatrix: MATRIX });
  now.go(5); rec.motion(motionEvent([1.5, -2, 0.25], [0.1, 9.7, 0.4]));
  now.go(5); c.o.onUpdate({ type: 'processDone' });                                        // not an observation
  now.go(10); c.o.onUpdate({ type: 'updateMatrix', targetIndex: 0, worldMatrix: null });
  now.go(3); rec.motion({ rate: null, gravity: [0, 9.8, 0], interval: 16 }); // gravity only
  rec.add('screen', 90);
  rec.stop();
  now.go(50); rec.motion(motionEvent([9, 9, 9], [9, 9, 9])); c.o.onUpdate({ type: 'updateMatrix', targetIndex: 0, worldMatrix: MATRIX }); // after stop: nothing
  const f = JSON.parse(JSON.stringify(rec.json()));
  assert.equal(f.format, RECORD_FORMAT); assert.equal(f.version, RECORD_VERSION); assert.equal(RECORD_VERSION, 3);
  assert.deepEqual(f.time, { ...f.time, base: 'performance.now', unit: 'ms', started: 1000, stopped: 1033 });
  assert.deepEqual(f.rows.map((r) => r[1]), ['obs', 'rate', 'gravity', 'lost', 'gravity', 'screen']);
  assert.deepEqual(f.rows.map((r) => r[0]), [1010, 1015, 1015, 1030, 1033, 1033]);
  for (let i = 1; i < f.rows.length; i++) assert.ok(f.rows[i][0] >= f.rows[i - 1][0], 'in the order of time');
  for (const r of f.rows) assert.equal(r.length, f.columns[r[1]].length, `${r[1]} has its columns`);
  const obs = f.rows[0];
  assert.deepEqual(obs.slice(2, 4), [0, 'small-flat']);
  near(obs.slice(4, 7), SEEN.point); near(obs.slice(7, 10), SEEN.right); near(obs.slice(10, 13), SEEN.up);
  assert.deepEqual(f.rows[1].slice(2), [1.5, -2, 0.25, 16, null]);   // the last: the event's timeStamp (none here)
  assert.deepEqual(f.rows[2].slice(2), [0.1, 9.7, 0.4]);
  assert.deepEqual(f.counts, { obs: 1, lost: 1, rate: 1, gravity: 2, screen: 1, state: 0, mark: 0, frame: 0 });
  assert.deepEqual(f.meta, { page: 'test' });
  assert.deepEqual(Object.keys(f.columns), Object.keys(RECORD_COLUMNS));
  // starting again drops the rows before
  rec.start(); assert.equal(rec.rows.length, 0); assert.equal(rec.counts.obs, 0);
});

test('not recording changes nothing: the finder without onObserve, or with a recorder that is off, tracks the same and keeps nothing', async () => {
  const run = async (extra) => {
    const k = await finderWith(extra), poses = [];
    for (const m of [MATRIX, null, MATRIX]) {
      k.c.o.onUpdate({ type: 'processDone' });
      k.c.o.onUpdate({ type: 'updateMatrix', targetIndex: 0, worldMatrix: m });
      poses.push([k.origin.update(), k.root.position.toArray(), k.root.quaternion.toArray()]);
    }
    return { poses, states: k.states, frames: k.finder.frames, found: k.finder.found, finder: k.finder };
  };
  const bare = await run({});
  assert.deepEqual(bare.states, ['starting', 'looking', 'tracked', 'lost', 'tracked']);
  const off = recorder();
  const withOff = await run({ onObserve: (o) => off.observe(o) });
  assert.deepEqual(withOff.poses, bare.poses);
  assert.deepEqual([withOff.states, withOff.frames, withOff.found], [bare.states, bare.frames, bare.found]);
  assert.equal(off.rows.length, 0); assert.equal(off.on, false);
  off.motion(motionEvent([1, 2, 3], [0, 9.8, 0])); assert.equal(off.add('mark', 'x'), false); assert.equal(off.rows.length, 0);
  // and recording does not change the tracking either
  const on = recorder().start();
  const withOn = await run({ onObserve: (o) => on.observe(o) });
  assert.deepEqual(withOn.poses, bare.poses); assert.deepEqual(withOn.states, bare.states);
  assert.deepEqual([on.counts.obs, on.counts.lost], [2, 1]);
});

test('motion: listens only between start and detach; the screen angle is a row; the finder of rows has a limit', () => {
  const ls = {}, so = { angle: 90, l: {}, addEventListener(t, f) { this.l[t] = f; }, removeEventListener(t) { delete this.l[t]; } };
  const win = { screen: { orientation: so }, addEventListener(t, f) { ls[t] = f; }, removeEventListener(t) { delete ls[t]; } };
  const now = clock(), rec = recorder({ now, limit: 4 }).start();
  const detach = motionSource(win).on({ motion: (s) => rec.motion(s), screen: (a) => rec.add('screen', a) });
  assert.equal(typeof ls.devicemotion, 'function');
  now.go(16); ls.devicemotion(rawEvent([0, 0, 1], [0, 9.8, 0]));
  so.angle = 0; so.l.change();
  now.go(16); ls.devicemotion(rawEvent([0, 0, 1], [0, 9.8, 0]));   // one kept (the limit), one dropped
  detach();
  assert.deepEqual(Object.keys(ls), []); assert.deepEqual(Object.keys(so.l), []);
  assert.deepEqual(rec.rows.map((r) => [r[1], r[2]]), [['screen', 90], ['rate', 0], ['gravity', 0], ['screen', 0]]);
  assert.equal(rec.json().dropped, 2);
});

test('the motion sensors are asked for inside the tap where the browser asks (iOS); refused, the observations are still recorded', async () => {
  assert.equal(await motionSource({}).ask(), 'no-api');
  assert.equal(await motionSource({ DeviceMotionEvent: function () {} }).ask(), 'granted');   // Android, PC Chrome: no ask
  let asked = 0;
  const ios = (answer) => ({ DeviceMotionEvent: { requestPermission: () => { asked++; return typeof answer === 'string' ? Promise.resolve(answer) : Promise.reject(answer); } } });
  assert.equal(await motionSource(ios('denied')).ask(), 'denied');
  assert.equal(await motionSource(ios(Object.assign(new Error('x'), { name: 'NotAllowedError' }))).ask(), 'error:NotAllowedError');
  // the page's side: the ask is made before anything is awaited (inside the click)
  const el = () => ({ style: {}, children: [], l: {}, append(...c) { this.children.push(...c); }, addEventListener(t, f) { this.l[t] = f; }, click() {}, remove() {} });
  const doc = { createElement: el, body: el() };
  const mount = { ...el(), ownerDocument: doc };
  const saved = [], ls = {};
  const env = { ...ios('denied'), addEventListener(t, f) { ls[t] = f; }, removeEventListener(t) { delete ls[t]; } };
  const now = clock(), rec = recorder({ now });
  const page = offerRecord({ mount, rec, text: { 'record.start': 'REC', 'record.stop': 'STOP' }, env, meta: () => ({ who: 'test' }), save: (b, n) => saved.push([b, n]), name: () => 'r.json' });
  const button = mount.children[0];
  assert.equal(button.textContent, 'REC');
  asked = 0; button.l.click();
  assert.equal(asked, 1, 'asked at once, in the tap');
  assert.equal(button.textContent, 'STOP'); assert.equal(rec.on, true);
  assert.equal(await page.start(), 'denied');
  assert.equal(ls.devicemotion, undefined, 'refused: devicemotion is not listened to');
  rec.observe({ target: 0, ref: 'small-flat', ...SEEN });
  button.l.click();
  assert.equal(rec.on, false); assert.equal(saved.length, 1); assert.equal(saved[0][1], 'r.json');
  const f = JSON.parse(await saved[0][0].text());
  assert.deepEqual([f.counts.obs, f.counts.rate, f.meta.motion, f.meta.who], [1, 0, 'denied', 'test']);
  assert.ok(RECORD_TEXT.every((k) => typeof k === 'string'));
});

test("F1 one listener for the page: the recording and the check share motionSource, the permission is asked once; cameraUp is the check's formula", async () => {
  const { cameraUp } = await imp('motion.js');
  let added = 0, asked = 0; const ls = {};
  const win = { DeviceMotionEvent: { requestPermission: () => { asked++; return Promise.resolve('granted'); } }, addEventListener(t, f) { added++; ls[t] = f; }, removeEventListener(t) { delete ls[t]; } };
  const a = motionSource(win), b = motionSource(win); assert.equal(a, b); assert.equal(a.state, 'ask');
  const [x, y] = [a.ask(), b.ask()]; assert.equal(asked, 1); assert.equal(await x, 'granted'); assert.equal(await y, 'granted');
  const one = [], two = [];
  const off1 = a.on({ motion: (s) => one.push(s) }), off2 = b.on({ motion: (s) => two.push(s), screen: (g) => two.push(g) });
  assert.equal(added, 1); assert.equal(a.listeners, 1); assert.equal(a.subscribers, 2);
  ls.devicemotion(rawEvent([1, 2, 3], [0, 9.8, 0]));
  assert.deepEqual(one[0].rate, [1, 2, 3]); assert.deepEqual(one[0].gravity, [0, 9.8, 0]); assert.deepEqual(two, [0, one[0]]);
  off1(); assert.equal(typeof ls.devicemotion, 'function'); off2(); assert.equal(ls.devicemotion, undefined); assert.equal(a.listeners, 0);
  // record.js and gauge.js read the sensors through the one part and have no listener or ask of their own
  for (const f of ['record.js', 'gauge.js']) {
    const s = fs.readFileSync(path.join(staticDir, f), 'utf8');
    assert.match(s, /import \{ motionSource[^}]*\} from '\.\/motion\.js'/); assert.doesNotMatch(s, /addEventListener\('devicemotion'|requestPermission\(/);
  }
  near(cameraUp([0, 9.8, 0], 0), [0, 1, 0]); near(cameraUp([0, 9.8, 0], 90), [-1, 0, 0]);
  assert.equal(cameraUp([0, 30, 0], 0, { min: 6, max: 14 }), null); assert.equal(cameraUp(null, 0), null);
});

test("D1 the camera's frames: a 'frame' row for each frame the <video> shows while recording (requestVideoFrameCallback), none before or after; no such call, nothing", async () => {
  const video = () => { const v = { cbs: new Map(), n: 0, requestVideoFrameCallback(f) { this.cbs.set(++this.n, f); return this.n; }, cancelVideoFrameCallback(id) { this.cbs.delete(id); },
    show(m) { const fs = [...this.cbs.values()]; this.cbs.clear(); for (const f of fs) f(0, m); } }; return v; };
  assert.equal(watchFrames({}, recorder()), null, 'no requestVideoFrameCallback: not watched');
  const el = () => ({ style: {}, children: [], l: {}, append(...c) { this.children.push(...c); }, addEventListener(t, f) { this.l[t] = f; }, click() {}, remove() {} });
  const doc = { createElement: el, body: el() }, mount = { ...el(), ownerDocument: doc };
  const now = clock(), rec = recorder({ now }), saved = [];
  const page = offerRecord({ mount, rec, text: {}, env: {}, save: (b) => saved.push(b) });
  const v = video();
  page.frames(v); v.show({ captureTime: 990, expectedDisplayTime: 1016, mediaTime: 1.5, presentedFrames: 3 });
  assert.equal(rec.rows.length, 0, 'not recording: nothing');
  page.start(); page.frames(v); page.frames(v);
  now.go(5); v.show({ captureTime: 990.25, expectedDisplayTime: 1016, mediaTime: 1.5, presentedFrames: 3 });
  now.go(33); v.show({ expectedDisplayTime: 1049, mediaTime: 1.533333, presentedFrames: 4 });   // a browser without captureTime
  page.stop();
  v.show({ captureTime: 1050, presentedFrames: 5 });
  const f = JSON.parse(await saved[0].text());
  assert.equal(f.version, 3);
  assert.deepEqual(f.rows, [[1005, 'frame', 990.25, 1016, 1.5, 3], [1038, 'frame', null, 1049, 1.533333, 4]], 'one row a frame, watched once');
  assert.equal(f.counts.frame, 2); assert.equal(v.cbs.size, 0, 'stopped: no callback left');
  for (const r of f.rows) assert.equal(r.length, f.columns.frame.length);
});
