// origin-kf.js — the keeper in use: the observations and the motion sensors put together by a Kalman filter: 'kf'.
// The page takes it with ?fuse=1 (and ?fuse=kf), the tools without --keeper. The keeper of before ('fused',
// origin-fuse.js) stays: ?fuse=fused, --keeper fused. What both do with a sample and an observation before
// deciding how much to take is one piece of code there (sightings()); the helpers of turns and vectors are its too.
//
// What is the same as 'fused' (its own parts are used: tiltFilter, leverLearner): the gyro's step carries the World at
// every sample; up is gravity's; an observation's picture was taken delay_ms before and is carried to now by the gyro's
// turn since; its World takes gravity's up for its Y while that agrees with the row's placement; the sign of gravity is
// found from the pictures; the lever is learned from pairs of pictures.
// What is different — how much of an observation is taken:
//   'fused'  one fixed part, dt / (correct_tau_s + dt), for the turn and the place alike; the drift by bias_tau_s; an
//            observation is refused by fixed sizes (reject_deg, reject_m: metres).
//   'kf'     the filter keeps how uncertain it is (a covariance) and takes the part that follows from it:
//     the turn   the error of the World's turn (3, degrees, the camera's space) and of the drift taken off the rates
//                (3, degrees a second): one 6 x 6 covariance. Every sample it is turned with the World and grows by the
//                gyro's noise (gyro_noise), by a part of the turn itself (turn_noise: the scale of the rates, the
//                samples' times) and the drift's walk (bias_walk). An observation's turn is uncertain by obs_yaw_deg
//                about up and obs_tilt_deg across it when its up is gravity's, by obs_ref_deg all round when it is the
//                reference's own; and by the turn the camera made in delay_err_ms (while turning fast a picture says
//                less: the gyro is believed; standing still, the pictures are averaged: the things do not shake).
//     the place  the World's place and its speed beyond the turn, one 2 x 2 covariance for the three axes. All its
//                sizes are parts of the distance to the World (pos_rel, walk_rel, acc_rel, lost_rel, sway_rel): nothing is in
//                metres, so a reference far away, or a row whose width is not the real one, is judged the same way.
//     lost       no observation: the covariance goes on growing (the heading by the gyro, the place by lost_rel); the
//                tilt is held by gravity's up (an observation of the two axes across up, up_deg). Seen again, the part
//                taken follows: after a blink nearly nothing moves, after a long while the observation is taken whole.
//     at the loss the finder's last pictures of a reference that is leaving are its worst (E2: on the records of 2026-12-07/08 the
//                last observation stands 5..30 degrees about up off the one of a second before carried by the gyro),
//                and they were taken: the turn, its covariance and the drift go back to what they were edge_s before
//                the last sighting, carried from there by the gyro; the reference's centre stays where the last picture
//                had it. The way the speed made since the last picture is taken back (no picture will say it went on).
//     judged     an observation farther than `gate` (in the filter's own standard deviations: the turn or the place)
//                is not taken (status().rejected); after reject_max in a row, or at the first sighting after lost, the
//                filter starts again from the observation.
//     the lever  learned and judged as 'fused' does (lever_off_rel, lever_off_min_m: FUSE_DEFAULTS'). The observation
//                at which the lever in use became another: the place is taken whole, the turn and the drift are not
//                (the lever moves a place only).
// Not used here of FUSE_DEFAULTS: correct_tau_s, speed_gain, learn_max_deg, bias_tau_s, hold_tau_s, reject_deg,
// reject_m, judge_s. Nothing here knows a model of device, an event or a sentence.

import { put, NO_QUALITY, TRACKED } from './origin.js';
import { tiltFilter, leverLearner, sightings, turn, arc, offerFuse, FUSE_DEFAULTS, RAD, dot, norm3, unit, less, plus, conj, mulQ, unitQ, rotvec, fromRotvec } from './origin-fuse.js';

export const KF_KEEPER = 'kf';

export const KF_DEFAULTS = Object.freeze({
  ...FUSE_DEFAULTS,
  gyro_noise: 1,       // the turn's error grows by this (degrees over the root of a second) while carried
  turn_noise: 0.1,     //   and by this part of the rate (the same unit: turning at 100 degrees a second, 10)
  bias_walk: 0.02,     // the drift wanders by this (degrees a second over the root of a second)
  bias_first: 1,       //   and is not known within this at the start (degrees a second)
  gap_dps: 90,         // a gap in the samples: the turn during it is not known within this rate
  obs_yaw_deg: 1,      // an observation's turn about up is uncertain by this (its up is gravity's)
  obs_tilt_deg: 1,     //   and across up by this
  obs_ref_deg: 4,      // an observation whose up is the reference's own: by this all round
  delay_err_ms: 40,    // the picture's time is not known within this: the turn made in it is added to the three above
  up_deg: 2,           // lost: gravity's up holds the tilt, uncertain by this over gravity_tau_s
  edge_s: 0.5,         // lost: the turn and the drift go back to what they were this long before the last sighting (0: they stay)
  gate: 6,             // an observation farther than this many standard deviations is not taken
  pos_rel: 0.03,       // an observation's place is uncertain by this part of the distance
  walk_rel: 0.05,      // seen: the place wanders by this part of the distance (over the root of a second)
  acc_rel: 1,          //   and the speed by this (a second, over the root of a second; 0: no speed is kept). An observation reads the place of `lag` ago:
                       //   place - lag * speed (E2: read as the place alone, the speed fed itself and ran away)
  lost_rel: 0.05,      // lost: the place wanders by this part of the distance (over the root of a second)
  sway_rel: 0.03,      // turning: the place wanders by this part of the distance for a radian (the lever is not known better)
});

const mat = (n, m, f) => Array.from({ length: n }, (_, i) => Array.from({ length: m }, (_, j) => f(i, j)));
const mul = (A, B) => mat(A.length, B[0].length, (i, j) => A[i].reduce((s, a, k) => s + a * B[k][j], 0));
const inv3 = (M) => { const c = (i, j) => M[(i + 1) % 3][(j + 1) % 3] * M[(i + 2) % 3][(j + 2) % 3] - M[(i + 1) % 3][(j + 2) % 3] * M[(i + 2) % 3][(j + 1) % 3];
  const d = M[0][0] * c(0, 0) + M[0][1] * c(0, 1) + M[0][2] * c(0, 2); return mat(3, 3, (i, j) => c(j, i) / d); };

/**
 * The turn's part of the filter: turnFilter({ ...KF_DEFAULTS }) -> { P, first(R), carried(step, dt, rate), gap(s),
 * seen(nu, R) -> { d, take() -> [3 of the turn (degrees), 3 of the drift (degrees a second)] }, sigma() }.
 * The error: the World's true turn = the error's turn after the estimate's (the camera's space); a drift not taken off
 * adds to it by its size every second. nu: what is left between an observation and the estimate (rotvec, degrees),
 * R its covariance (3 x 3, degrees squared); d: how far that is in standard deviations; take(): the filter takes it.
 */
export function turnFilter(o = KF_DEFAULTS) {
  let P = mat(6, 6, (i, j) => (i === j && i >= 3 ? o.bias_first ** 2 : 0));
  const sym = (A) => mat(6, 6, (i, j) => (A[i][j] + A[j][i]) / 2);
  const f = {
    get P() { return P; },
    /** start again from an observation: the turn is as uncertain as it; what is known of the drift stays */
    first(R) { P = mat(6, 6, (i, j) => (i < 3 && j < 3 ? R[i][j] : i >= 3 && j >= 3 ? P[i][j] : 0)); },
    /** the covariance as it was noted (a copy of P) */
    restore(Q) { P = Q.map((r) => r.slice()); },
    carried(step, dt, rate) {
      const cols = [[1, 0, 0], [0, 1, 0], [0, 0, 1]].map((e) => turn(step, e));
      const F = mat(6, 6, (i, j) => (i < 3 ? (j < 3 ? cols[j][i] : i === j - 3 ? dt : 0) : i === j ? 1 : 0));
      const q = (o.gyro_noise ** 2 + (o.turn_noise * rate) ** 2) * dt, qb = o.bias_walk ** 2 * dt;
      const A = mul(mul(F, P), mat(6, 6, (i, j) => F[j][i]));
      P = sym(mat(6, 6, (i, j) => A[i][j] + (i === j ? (i < 3 ? q : qb) : 0)));
    },
    gap(s) { const q = (o.gap_dps * s) ** 2; P = mat(6, 6, (i, j) => P[i][j] + (i === j && i < 3 ? q : 0)); },
    seen(nu, R) {
      const Si = inv3(mat(3, 3, (i, j) => P[i][j] + R[i][j]));
      return { d: Math.sqrt(Math.max(0, dot(nu, Si.map((r) => dot(r, nu))))),
        take() { const K = mul(P.map((r) => r.slice(0, 3)), Si), KP = mul(K, P.slice(0, 3)); P = sym(mat(6, 6, (i, j) => P[i][j] - KP[i][j])); return K.map((r) => dot(r, nu)); } };
    },
    sigma: () => Math.sqrt(Math.max(0, P[0][0] + P[1][1] + P[2][2]) / 3),
  };
  return f;
}

/**
 * The keeper 'kf'. fuse: the values over KF_DEFAULTS (the page's). status(): as fusedKeeper's (the page reads the same
 * names), and sigma_deg / sigma_m (how uncertain the filter holds the World's turn and place now), sigmas (how far the
 * last observation was, in standard deviations).
 */
export function kfKeeper({ fuse = {}, now = () => performance.now() } = {}) {
  const o = { ...KF_DEFAULTS, ...fuse };
  const tilt = tiltFilter(o), lever = leverLearner(o), front = sightings(o, tilt, lever, now), kt = turnFilter(o);
  let pp = 0, pv = 0, vv = 0;   // the place's covariance: place, place with speed, speed (the same for the three axes)
  let prevT = null, gapFrom = null;
  const carry = (g, p) => less(turn(g, plus(p, lever.lever)), lever.lever);
  let root = null, state = 'none', lostAt = 0, shakenAt = 0;
  let pose = null, vel = [0, 0, 0], inRow = 0;   // the World now (the estimate, and what is drawn), its speed beyond the turn
  const stat = { carried: false, off_deg: null, off_m: null, sigmas: null, moved: false, rejected: 0 };
  const show = () => { if (pose) { put(root, pose); root.updateMatrixWorld?.(true); } };
  const still = () => { vel = [0, 0, 0]; pv = 0; vv = 0; };
  let hist = [], centre = null;   // the turn, its covariance and the drift after each sighting taken (the last 1.5 s): { at, q, P, bias }; the reference's centre in the last picture: { p, at }
  /**
   * Lost: the finder's last pictures of a reference that is leaving are the worst ones (its plane swings by tens of degrees
   * before it is gone), and they were taken. The turn, its covariance and the drift go back to what they were edge_s
   * before the last sighting (the first of this stretch, if it was shorter), carried from there by the gyro; the
   * reference's centre stays where the last picture had it (the centre is seen well to the end).
   */
  /** Lost: the way the speed made since the last picture is taken back — no picture will say whether it went on (a speed read off a wrong lever would stay in the kept place). */
  const ahead = () => { if (pose && centre) { const s = Math.max(0, Math.min(0.5, (tilt.at - centre.at) / 1000)); pose.position = pose.position.map((c, i) => c - vel[i] * s); } };
  const edge = () => {
    const T = tilt.at, lastAt = hist.at(-1)?.at, snap = lastAt === undefined || !(o.edge_s > 0) ? null : [...hist].reverse().find((h) => h.at <= lastAt - o.edge_s * 1000) ?? hist[0];
    hist = [];
    if (!snap || !pose || snap.at >= T || T - snap.at > 1900) return;
    const g = tilt.between(snap.at, T), gp = centre?.p ? tilt.between(centre.at, T) : null;
    if (!g) return;
    const q = unitQ(mulQ(g, snap.q)), dt = (T - snap.at) / 1000;
    if (gp) { const c = carry(gp, centre.p); pose.position = plus(c, turn(mulQ(q, conj(pose.quaternion)), less(pose.position, c))); }
    pose.quaternion = q; kt.restore(snap.P); kt.carried(g, dt, norm3(rotvec(g)) / dt); tilt.bias = [...snap.bias];
  };
  const lose = () => { state = 'held'; lostAt = now(); shakenAt = tilt.shaken_s; stat.moved = false; ahead(); edge(); front.lost(); inRow = 0; still(); };
  /** an observation's turn: how uncertain (u: gravity's up now, when its up is gravity's; rate: the camera's, degrees a second) */
  const Rob = (u, rate) => { const e = (o.delay_err_ms / 1000 * rate) ** 2;
    return u ? mat(3, 3, (i, j) => (i === j ? o.obs_tilt_deg ** 2 + e : 0) + (o.obs_yaw_deg ** 2 - o.obs_tilt_deg ** 2) * u[i] * u[j]) : mat(3, 3, (i, j) => (i === j ? o.obs_ref_deg ** 2 + e : 0)); };
  return {
    name: KF_KEEPER,
    start(r) { root = r; },
    motion(sample) {
      const before = prevT; prevT = sample.t;
      const step = front.sample(sample), dt = tilt.dt;
      stat.carried = !!(pose && step);
      if (!pose) return;
      if (!step) { gapFrom ??= before ?? sample.t; still(); return; }   // the turn is not known: the World stays, and is less certain
      if (gapFrom !== null) { kt.gap(Math.max(0, sample.t - gapFrom) / 1000); gapFrom = null; }
      const rate = dt > 0 ? norm3(rotvec(step)) / dt : 0;
      kt.carried(step, dt, rate);
      pose.position = carry(step, pose.position); pose.quaternion = unitQ(mulQ(step, pose.quaternion)); vel = turn(step, vel);
      const far = norm3(pose.position), sway = (o.sway_rel * far * rate * RAD) ** 2 * dt;
      if (state === 'tracked') {
        pose.position = pose.position.map((c, i) => c + vel[i] * dt);
        pp += 2 * dt * pv + dt * dt * vv + sway + (o.walk_rel * far) ** 2 * dt; pv += dt * vv; vv += (o.acc_rel * far) ** 2 * dt;
        front.note(pose.quaternion, dt);
      } else if (state === 'held') {
        pp += (o.lost_rel * far) ** 2 * dt + sway;
        if (tilt.up && front.ownUp && dt > 0) {   // gravity's up observes the tilt: the two axes across up (about up: nothing said)
          const u = tilt.up, r = o.up_deg ** 2 * Math.max(1, o.gravity_tau_s / dt);
          const x = kt.seen(rotvec(arc(unit(turn(pose.quaternion, front.ownUp)), u)), mat(3, 3, (i, j) => (i === j ? r : 0) + 1e8 * u[i] * u[j])).take();
          const c = fromRotvec(x.slice(0, 3));
          pose.position = turn(c, pose.position); pose.quaternion = unitQ(mulQ(c, pose.quaternion));
        }
      }
    },
    observe(ob) {
      if (ob.reset) { state = 'none'; pose = null; front.reset(); inRow = 0; still(); hist = []; centre = null; return; }
      const r = front.read(ob);
      if (!r) { if (state === 'tracked') lose(); return; }
      const { t, at, u, g, byUp, seen } = r;
      const far = norm3(seen.position), rp = (o.pos_rel * far) ** 2;
      const swapped = front.pair(ob, r);
      if (!g || !pose) { pose = { ...seen }; kt.first(Rob(byUp && u, 0)); pp = rp; still(); if (!g) front.ownUp = null; stat.sigmas = null; }   // no sensors: as observed, at once
      else {
        // The World is kept as of the newest sample (tilt.at), the picture is of `lag` before that: its place is set against
        // where the World was then — its place now less the way its speed made since (the observation reads place - lag * speed).
        const lag = Math.max(0, (Math.min(t, tilt.at) - at) / 1000), rate = lag > 0 ? norm3(rotvec(g)) / lag : 0, R = Rob(byUp && u, rate);
        const to = { position: carry(g, seen.position), quaternion: mulQ(g, seen.quaternion) };
        const rest = rotvec(mulQ(to.quaternion, conj(pose.quaternion))), step = to.position.map((c, i) => c - (pose.position[i] - vel[i] * lag));
        stat.off_deg = norm3(rest); stat.off_m = norm3(step);
        let hp, hv, s; const H = () => { hp = pp - lag * pv; hv = pv - lag * vv; s = Math.max(hp - lag * hv, 0) + rp; }; H();
        const m = kt.seen(rest, R), was = state === 'tracked';
        stat.sigmas = Math.max(m.d, stat.off_m / Math.sqrt(s));
        if (stat.sigmas > o.gate && !swapped && was && inRow < o.reject_max) { inRow++; stat.rejected++; return; }   // not taken: the World goes on being carried
        if (stat.sigmas > o.gate && !swapped) {   // seen again far from where it was kept, or refused too often: the filter starts again from the observation
          pose = { ...to, scale: seen.scale }; kt.first(R); pp = rp; still();
        } else {
          if (swapped) { pp = 1e6 * rp; pv = 0; H(); }   // carried by the wrong lever: the place is taken whole
          const x = m.take();
          pose.quaternion = unitQ(mulQ(fromRotvec(x.slice(0, 3)), pose.quaternion));
          if (was) tilt.learn(x.slice(3));
          const kp = hp / s, kv = hv / s;
          pose.position = pose.position.map((c, i) => c + kp * step[i]); vel = vel.map((c, i) => c + kv * step[i]);
          pp -= kp * hp; pv -= kp * hv; vv -= kv * hv; pose.scale = seen.scale;
        }
      }
      front.taken(t, pose.quaternion, u);
      if (g) { hist.push({ at: tilt.at, q: [...pose.quaternion], P: kt.P.map((row) => row.slice()), bias: [...tilt.bias] }); if (hist[0].at < tilt.at - 1500) hist.shift(); } else hist = [];
      centre = { p: Array.isArray(ob.point) && ob.point.length === 3 ? ob.point : null, at };
      inRow = 0; state = 'tracked';
      show();
    },
    update() {
      show();
      if (state !== 'held') return state === 'tracked' ? TRACKED : NO_QUALITY;
      stat.moved = tilt.shaken_s - shakenAt > o.moved_s;
      return { state, held_s: Math.max(0, (now() - lostAt) / 1000), ...(stat.moved ? { moved: true } : {}) };
    },
    status() {
      return { ...front.status(), ...stat, carried: stat.carried && !!front.up(), sigma_deg: pose ? kt.sigma() : null, sigma_m: pose ? Math.sqrt(Math.max(0, pp)) : null };
    },
    stop() {},
  };
}

/** The page's side: offerFuse's (the one motion source, the permission), with this keeper in fusedKeeper's stead. */
export function offerKf({ origin, fuse = {}, now, ...rest } = {}) {
  const f = offerFuse({ origin, fuse, now, ...rest });
  return { ...f, keeper: () => kfKeeper({ fuse, ...(now ? { now } : {}) }), status: () => (origin.keeper?.name === KF_KEEPER ? origin.keeper.status() : null) };
}
