// The trial keeper 'kf' (origin-kf.js): a Kalman filter in the fusing keeper's stead.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { worldOf } from '../../ar_nodes/static/origin.js';
import { kfKeeper, turnFilter, offerKf, KF_KEEPER, KF_DEFAULTS } from '../../ar_nodes/static/origin-kf.js';
import { FUSE_DEFAULTS, leverLearner, sightings } from '../../ar_nodes/static/origin-fuse.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const ROW = { id: 'marker', width_m: 0.18, aspect: 1, height_m: 0.18, placement: 'floor', in_world: { position: [0, 0, 0.09], yaw_deg: 0 }, world_scale: 1 };
const fakeRoot = () => { const r = { p: null, q: null, s: 1, position: { fromArray: (a) => { r.p = [...a]; } }, quaternion: { fromArray: (a) => { r.q = [...a]; } }, scale: { setScalar: (k) => { r.s = k; } } }; return r; };
const I3 = (v) => [[v, 0, 0], [0, v, 0], [0, 0, v]];

test('D kf without samples is the keeper of before: seen puts the root at the observation, lost keeps it', () => {
  let clock = 0; const k = kfKeeper({ now: () => clock }), root = fakeRoot(); k.start(root);
  assert.equal(k.name, KF_KEEPER);
  const ob = { t: 0, target: 0, ref: 'marker', row: ROW, point: [0.1, -0.2, -1], right: [1, 0, 0], up: [0, 0, -1] }, w = worldOf(ob);
  assert.ok(w, 'the observation gives a World');
  k.observe(ob);
  assert.deepEqual(root.p, w.position); assert.deepEqual(root.q, w.quaternion);
  assert.equal(k.update().state, 'tracked');
  clock = 100; k.observe({ t: 100, lost: true });
  assert.equal(k.update().state, 'held'); assert.deepEqual(root.p, w.position);
  assert.equal(k.status().motion, 'none'); assert.equal(k.status().rejected, 0);
});

test('D the turn\'s filter: carried, it is less certain (more so while turning); what is taken of an observation follows from that; far off is far in its own measure', () => {
  const step = (deg) => [0, Math.sin(deg * Math.PI / 360), 0, Math.cos(deg * Math.PI / 360)];
  const f = turnFilter(KF_DEFAULTS); f.first(I3(1)); assert.ok(Math.abs(f.sigma() - 1) < 1e-9);
  const sure = f.seen([1, 0, 0], I3(1)); assert.ok(Math.abs(sure.d - 1 / Math.sqrt(2)) < 1e-9);
  const x = sure.take(); assert.ok(Math.abs(x[0] - 0.5) < 1e-9, 'as certain as the observation: half is taken'); assert.ok(f.sigma() < 1);
  const still = turnFilter(KF_DEFAULTS), turning = turnFilter(KF_DEFAULTS); still.first(I3(1)); turning.first(I3(1));
  for (let i = 0; i < 60; i++) { still.carried(step(0), 1 / 60, 0); turning.carried(step(2), 1 / 60, 120); }
  assert.ok(still.sigma() > 1 && turning.sigma() > 3 * still.sigma(), `${still.sigma()} ${turning.sigma()}`);
  assert.ok(turning.seen([1, 0, 0], I3(1)).take()[0] > 0.95, 'uncertain: nearly all of it');
  const tight = turnFilter(KF_DEFAULTS); tight.first(I3(0.01)); assert.ok(tight.seen([10, 0, 0], I3(1)).d > KF_DEFAULTS.gate);
  const drift = turnFilter(KF_DEFAULTS); drift.first(I3(1)); for (let i = 0; i < 120; i++) drift.carried(step(0), 1 / 60, 0);
  assert.ok(Math.abs(drift.seen([1, 0, 0], I3(1)).take()[3]) > 0.05, 'a difference gathered over time is also read as drift');
});

test('D kf has fused\'s values and its own, and fused\'s status names; the page\'s side hands this keeper; no model of device', () => {
  for (const k of Object.keys(FUSE_DEFAULTS)) assert.equal(KF_DEFAULTS[k], FUSE_DEFAULTS[k], k);
  for (const k of ['gate', 'pos_rel', 'walk_rel', 'lost_rel', 'sway_rel', 'lever_off_rel', 'obs_yaw_deg']) assert.ok(Number.isFinite(KF_DEFAULTS[k]), k);
  const st = kfKeeper({ now: () => 0 }).status();
  for (const k of ['motion', 'used', 'off_deg', 'rejected', 'explained', 'up_unused', 'uncarried', 'unstepped', 'unchecked', 'bias_dps', 'delay_ms', 'gravity_sign', 'lever_m', 'sigma_deg']) assert.ok(k in st, k);
  const origin = { keeper: null, motion() {} }, f = offerKf({ origin, env: { addEventListener() {}, removeEventListener() {} }, now: () => 0 });
  origin.keeper = f.keeper(); assert.equal(origin.keeper.name, 'kf'); assert.equal(f.status().motion, 'none'); f.stop();
  const src = fs.readFileSync(path.join(here, '../../ar_nodes/static/origin-kf.js'), 'utf8');
  assert.ok(!/iphone|ipad|android|safari|chrome|\bios\b/i.test(src), 'no model of device, no browser');
});

