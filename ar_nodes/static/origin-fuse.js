// origin-fuse.js — the keeper that puts the observations and the device's motion sensors together: 'fused'
// (the keeper of before: ?fuse=fused; the one in use is 'kf', origin-kf.js, which uses this file's tiltFilter,
// leverLearner and sightings).
//
// One way, seen or lost: the World is a thing fixed in the room, so the gyro's turn carries it about the camera at
// every sample. An observation says where the World was when its picture was taken; it is carried by the gyro's turn
// since then, set against the World as it is now, and the difference is taken little by little.
//
//   carried     every sample: the World (its place, its turn, its speed) is turned about the camera by the gyro's step.
//               The place is not kept by the sensors (the acceleration is not summed): between observations it goes on
//               at the speed the last two observations gave; lost, that speed is 0 (the visitor is taken to stand).
//   up          one unit vector in the camera's space: gravity's up, carried by the gyro between the gravity readings
//               and pulled to each reading with the time `gravity_tau_s` (tiltFilter).
//   observed    the picture of an observation was taken `delay_ms` before it arrives (the page's value: the device's
//               and the finder's matter). Its World (the point and the right as they are, up for its Y while up agrees
//               with the tilt the row's `placement` says within `agree_deg`; else the observation as it is, counted in
//               status().disagree) is carried by the gyro's turn from then to now, and by the speed.
//   corrected   the difference between that and the World is taken by the part `correct` says (0..1). The default
//               (pull): dt / (correct_tau_s + dt), dt the time since the observation before, and nothing else. This
//               World is the estimate: the most certain one, not the one drawn. status().off_deg / off_m: the last
//               difference.
//   shown       what is drawn is the estimate itself, at every sample and at every sighting: no second World follows
//               it. How fast a difference is taken (`correct_tau_s`) is the one smoothing between an observation and
//               what is drawn; seen again after a while, nearly all of the difference is taken with the first
//               sighting (dt is long): the things are put right in one go, they do not slide.
//   the centre  a phone in a hand is turned about a centre that is not the camera (an elbow, a wrist, the body): its
//               turn moves it. The lever — from that centre to the camera, in the camera's space — is learned while
//               seen (leverLearner): two pictures up to `lever_span_s` apart, the gyro's turn between them (at least
//               `lever_min_deg`) and how far the reference's point went beyond that turn about the camera. It is used in
//               the two places a turn carries a place — the World carried at every sample, an observation carried to
//               now — as p -> turn(p + lever) - lever, and nowhere else: lost, the turn and the lever give the move.
//               Not fixed to a length; nothing learned (or `lever_tau_s` 0): the lever is 0, the turn is about the camera.
//               Not learned from (status().lever_cut): a pair no turn in the hand explains — it asks for a lever
//               longer than `lever_max_m`, for a centre farther in front of the camera than `lever_front_m`, or the
//               point went more than `lever_off_rel` of its distance along the turn's axis (a step, walking). A pair a
//               lever already believed does not explain within that is kept aside; `lever_renew_n` such in a row that one
//               other lever explains: that one is taken (the grip changed; status().lever_renewed) — else the lever
//               stays. The screen turned (the samples' angle): what was learned weighs `lever_regrip_keep` of before.
//               In doubt (L2): from half of `lever_renew_n` pairs kept aside that one other lever explains, that lever
//               is the one in use (the believed one is kept until `lever_renew_n`; a pair it explains: it is in use again).
//               The observation at which the lever in use became another is taken whole — the World was carried by
//               the wrong lever, the difference is not noise (the drift learns only the usual part of it). Lost in doubt: the other lever
//               is kept (no picture will say more).
//   learning    seen: the turn left in the difference is the gyro's drift (its bias); the part taken, over
//               `bias_tau_s`, is added to the drift taken off every rate. A difference larger than `learn_max_deg` is
//               not learned from. Kept in the device's axes, so a turn of the screen does not spoil it.
//   lost        the World goes on being carried; its tilt is pulled to up with the time `hold_tau_s` (the World's own
//               up was noted while seen). A gap in the samples: the turn during the gap is not known; the World stays
//               as it was and is carried from there on. Walking is not seen.
//   moved       lost: the readings of gravity were out of gravity_min..max for more than moved_s in all since lost:
//               the visitor is walking or swinging the phone. The quality says so (update() -> { ..., moved: true })
//               and the page or the host may hide or dim the World.
//   judged      seen: an observation within judge_s of the last one taken is set against that one carried by the gyro;
//               one that turns by more than reject_deg or steps by more than reject_rel of its distance (a plane turned over, a wrong
//               solution of the finder) is not taken: the World goes on being carried. After reject_max such in a row
//               the next is taken (the gyro may be the wrong one). status().rejected.
//   no sensors  no samples, or none for `stale_ms`, or a gap since the picture: exactly 'observed' (seen: the
//               observation, at once; lost: it stays).
//
// The samples are motion.js's (the device's frame); the camera's space is that frame turned by the screen's
// angle (cameraVec). Their time is the sample's own (motion.js sampleClock), on the clock of now(): several arriving at
// once each turn the World by their own part, and the newest sample may be older than now.
// Which way gravity reads (+9.8 or -9.8 towards up) differs between devices and is found from the pictures
// (gravity_sign 0): `sign_n` sightings in a row whose reference stands the other way up than the reading says (within
// agree_deg of the opposite), and the reading is taken the other way round. A reference really put upside down against
// its row's placement is therefore followed (as 'observed' follows it); the page can fix the sign (1 | -1).
// The gyro's sign is not found: rate_sign is the page's.
// Not working is said in status() as values (the page has the sentences): up_unused, unstepped, uncarried, unchecked, unexplained.
// Nothing here knows a model of device, an event or a sentence.

import { worldOf, put, NO_QUALITY, TRACKED } from './origin.js';
import { expectedUp } from './origin-space.js';
import { motionSource, cameraVec, cameraUp } from './motion.js';

export const FUSED_KEEPER = 'fused';

export const FUSE_DEFAULTS = Object.freeze({
  gravity_sign: 0,     // +1: a device at rest reads +9.8 towards up (the specification); -1: it reads -9.8 towards up; 0: found from the pictures (starts at +1)
  sign_n: 5,           //   found: this many sightings in a row standing the other way up than the reading says turn the sign over
  rate_sign: 1,        // +1: rotationRate as the specification says; -1: the other way round
  gravity_tau_s: 2,    // up is pulled to a gravity reading with this time (the gyro carries it in between)
  gravity_min: 9.3,    // |accelerationIncludingGravity| outside min..max (m/s^2): the device is being moved, the
  gravity_max: 10.3,   //   reading is not used (the gyro alone carries up)
  agree_deg: 30,       // seen: up is used while it is within this of the tilt the row's placement says
  stale_ms: 500,       // no sample for this long: there are no sensors (as 'observed')
  step_max_ms: 100,    // a gap between samples longer than this is not carried by the gyro
  delay_ms: 80,        // an observation's picture was taken this long before the observation arrives (the page's value; provisional:
                       //   the records of 2026-12-07/08 put 40..80 under 120 on all four — to be set again with ?delay= on the devices)
  correct_tau_s: 0.1,  // the difference between the World and an observation is taken with this time

  speed_gain: 0.5,     // seen: the part of the speed two observations give that is taken (0: the place is not carried on)
  learn_max_deg: 3,    // seen: a difference larger than this is not learned from
  bias_tau_s: 5,       //   the drift is learned with this time (0: not learned)
  bias_max_dps: 3,     //   and is never larger than this (degrees a second)
  hold_tau_s: 1,       // lost: the World's tilt is pulled to up with this time
  reject_deg: 30,      // seen: an observation that turns the World by more than this against the gyro's carry is not taken
  reject_rel: 0.1,     //   or that steps it by more than this part of its distance (1 m away: 0.1 m; the camera's space counts in
                       //   the row's width_m, which need not be the picture's own: a part of the distance does not mind)
  reject_max: 5,       //   but after this many in a row the next is taken
  judge_s: 0.5,        //   only against a sighting at most this old (the speed too)
  moved_s: 0.4,        // lost: gravity out of range for longer than this in all: the quality says `moved`
  lever_tau_s: 3,      // the centre the device is turned about: learned with this time, counted while pairs come (0: not learned, the lever is 0)
  lever_span_s: 0.6,   //   from two pictures at most this far apart (the oldest in it)
  lever_min_deg: 2,    //   between which the gyro turned at least this
  lever_trust_deg: 6,  //   believed as the turns seen add up beyond this (before: nearer 0)
  lever_max_m: 1,      //   a pair asking for a lever longer than this is not a turn in the hand: not learned (0: not judged)
  lever_front_m: 0.1,  //   nor one asking for a centre farther in front of the camera than this (negative: not judged)
  lever_off_rel: 0.03, //   nor one whose point went farther than this part of its distance along the turn's axis; a pair this far from what a lever already believed says is kept aside (0: neither judged)
  lever_off_min_m: 0.03,  //     but never judged finer than this (metres: a reference near the camera)
  lever_renew_n: 4,    //   this many kept aside in a row that one other lever explains: that lever is taken
  lever_regrip_keep: 0.1,   // the screen turned: what was learned weighs this part of before (1: as before)
  explain_min_deg: 2,  // seen: two pictures up to lever_span_s apart between which the gyro turned at least this are a check of the gyro:
  explain_n: 120,       //   how much of the gyro's turn the pictures show, over about this many checks (status().explained: (|seen turn|^2 - |seen turn - gyro's|^2) / |gyro's|^2,
                       //   means: 1 the pictures turn as the gyro says, 0 by half of it, -1 not at all, -3 the other way. The finder's shaking adds no bias, only spread)
  explain_warn: 0.2,   //   from 20 checks on, explained under this: status().unexplained (the gyro's axes or signs are not the camera's)
  idle_n: 20,          // over about this many sightings (six times as many samples): the part that used gravity's up, was carried by the gyro, the samples that gave a step;
  idle_part: 0.5,      //   from half of that many on, a part under this: status().up_unused / uncarried / unstepped
});

export const RAD = Math.PI / 180;
export const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const unit = (a) => { const n = Math.hypot(a[0], a[1], a[2]); return n > 1e-12 ? [a[0] / n, a[1] / n, a[2] / n] : null; };
export const finite3 = (v) => Array.isArray(v) && v.length === 3 && v.every(Number.isFinite);
export const norm3 = (a) => Math.hypot(a[0], a[1], a[2]);
export const angleDeg = (a, b) => Math.acos(Math.max(-1, Math.min(1, dot(a, b)))) / RAD;

/** The quaternion (x, y, z, w) of the shortest turn that takes the unit vector a to the unit vector b. */
export function arc(a, b) {
  const d = dot(a, b);
  if (d < -1 + 1e-9) { const p = unit(cross(a, Math.abs(a[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0])); return [...p, 0]; }   // opposite: half a turn about any side
  const c = cross(a, b), n = Math.hypot(c[0], c[1], c[2], 1 + d);
  return [c[0] / n, c[1] / n, c[2] / n, (1 + d) / n];
}

/** v turned by the quaternion q. */
export function turn(q, v) {
  const u = [q[0], q[1], q[2]], t = cross(u, v).map((c) => 2 * c), k = cross(u, t);
  return [v[0] + q[3] * t[0] + k[0], v[1] + q[3] * t[1] + k[1], v[2] + q[3] * t[2] + k[2]];
}

export const conj = (q) => [-q[0], -q[1], -q[2], q[3]];
/** The rotation vector (degrees) of the quaternion q: its axis times its angle. */
export const rotvec = (q) => { const s = q[3] < 0 ? -1 : 1, v = [q[0] * s, q[1] * s, q[2] * s], n = Math.hypot(...v), a = 2 * Math.atan2(n, q[3] * s) / RAD;
  return n > 1e-12 ? v.map((c) => c / n * a) : [0, 0, 0]; };
/** The quaternion of the rotation vector v (degrees). */
export const fromRotvec = (v) => { const d = Math.hypot(...v), a = d * RAD; return d > 1e-12 ? [...v.map((c) => c / d * Math.sin(a / 2)), Math.cos(a / 2)] : [0, 0, 0, 1]; };
export const mulQ = (a, b) => [
  a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
  a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
  a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
  a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
];
export const unitQ = (q) => { const n = Math.hypot(...q); return q.map((c) => c / n); };
export const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
export const part = (dt, tau) => (tau > 0 && Number.isFinite(dt) ? dt / (tau + dt) : 1);
export const less = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const plus = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const det3 = (m) => m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1]) - m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0]) + m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0]);
const solve3 = (M, b) => { const d = det3(M); return Math.abs(d) > 1e-30 ? [0, 1, 2].map((j) => det3(M.map((row, i) => row.map((c, k) => (k === j ? b[i] : c)))) / d) : [0, 0, 0]; };

/**
 * Up in the camera's space and the gyro's steps, from the samples:
 * tiltFilter({ ...FUSE_DEFAULTS }) -> { up, at, bias, shaken_s, feed(sample) -> step, between(from, to) }.
 * A vector fixed in the room, seen from a frame turning at w, moves by -w x it: the gyro's step (a quaternion: camera
 * before the sample -> camera now, for things fixed in the room); then the pull to gravity. feed() gives the step, or
 * null when it is not known (the first sample, a gap, a sample without a rate). between(from, to): the steps of the
 * samples in from < t <= to put together (milliseconds, the samples' clock), or null when one of them is not known.
 */
export function tiltFilter(o = FUSE_DEFAULTS) {
  let steps = [];
  const f = {
    up: null, at: null, dt: 0, samples: 0, stepped: 0, part: null, angle: 0, shaken_s: 0, sign: o.gravity_sign < 0 ? -1 : 1,   // stepped: samples that gave a step; part: of the last ones   // shaken_s: all the time gravity's reading was out of range
    bias: [0, 0, 0],   // the gyro's drift in the device's axes (degrees a second, as the rates read), taken off every rate
    /** rest: degrees a second (camera's space) to add to the drift taken off */
    learn(rest) {
      const b = cameraVec(rest.map((c) => o.rate_sign * c), -f.angle);
      f.bias = f.bias.map((c, i) => c + b[i]);
      const n = Math.hypot(...f.bias);
      if (n > o.bias_max_dps) f.bias = f.bias.map((c) => c * o.bias_max_dps / n);
    },
    /** gravity reads the other way round than taken so far */
    flip() { f.sign = -f.sign; if (f.up) f.up = f.up.map((c) => -c); },
    between(from, to) {
      let g = [0, 0, 0, 1];
      for (const h of steps) if (h.t > from && h.t <= to) { if (!h.step) return null; g = mulQ(h.step, g); }
      return g;
    },
    feed(s) {
      const dt = f.at === null ? null : (s.t - f.at) / 1000;
      f.at = s.t; f.samples++;
      const carried = dt !== null && dt >= 0 && dt * 1000 <= o.step_max_ms;   // no time since the one before: no turn, and that is known
      if (!carried) f.up = null;   // the first sample, or after a gap: up starts again from gravity
      f.dt = carried ? dt : 0;
      f.angle = Number.isFinite(s.angle) ? s.angle : 0;
      const w = carried && finite3(s.rate) && cameraVec(s.rate.map((c, i) => c - f.bias[i]), s.angle);
      let step = null;
      if (w) {
        const rate = Math.hypot(...w) * RAD, axis = unit(w);
        step = axis ? [...axis.map((c) => c * Math.sin(-o.rate_sign * rate * dt / 2)), Math.cos(rate * dt / 2)] : [0, 0, 0, 1];
        if (f.up) f.up = unit(turn(step, f.up));
      }
      if (step) f.stepped++;
      f.part = f.part === null ? (step ? 1 : 0) : f.part + ((step ? 1 : 0) - f.part) / Math.min(f.samples, 6 * o.idle_n);
      steps.push({ t: s.t, step });
      if (steps[0].t < s.t - 3000) steps = steps.filter((h) => h.t >= s.t - 2000);
      if (carried && finite3(s.gravity)) { const m = Math.hypot(...s.gravity); if (m < o.gravity_min || m > o.gravity_max) f.shaken_s += dt; }
      const g = finite3(s.gravity) ? cameraUp(s.gravity.map((c) => c * f.sign), s.angle, { min: o.gravity_min, max: o.gravity_max }) : null;
      if (g) f.up = f.up ? unit(f.up.map((c, i) => c + part(dt, o.gravity_tau_s) * (g[i] - c))) ?? g : g;
      return step;
    },
  };
  return f;
}

/**
 * The centre the device is turned about, learned from pairs of pictures: leverLearner({ ...FUSE_DEFAULTS }) ->
 * { lever (the one in use), pairs, cut, renewed, off_m, why, swapped (the lever in use became another one at the last
 * pair), pair(g, y, dt, far), lost(), regrip() }.
 * lever: from the centre to the camera, in the camera's space (metres); a point fixed in the room at p goes, by the
 * gyro's turn g, to turn(g, p + lever) - lever. pair(g, y, dt): g the gyro's turn between two pictures (a quaternion),
 * y how far a point fixed in the room went beyond the turn about the camera (p_now - turn(g, p_then)), dt the seconds
 * since the observation before, far the point's distance from the camera (the along / off judgement is lever_off_rel of it;
 * lever_off_m, if given, is that judgement in metres in its stead) -> why: null (learned from, or the turn was too small), 'far' | 'front' | 'along' (cut:
 * no turn in the hand explains the pair), 'off' (kept aside: the lever now learned does not explain it), 'renewed' (the
 * pairs kept aside gave another lever: taken). y = (G - 1) lever: least squares over the pairs, the old ones weighing
 * less by lever_tau_s; the part of the lever along the turns' axis is not seen (and not needed): it stays near 0.
 * regrip(): the device is held another way now. Nothing here knows a hand, an arm or a device.
 */
export function leverLearner(o = FUSE_DEFAULTS) {
  const none = () => ({ N: [[0, 0, 0], [0, 0, 0], [0, 0, 0]], r: [0, 0, 0], n: 0 });
  const ridge = (o.lever_trust_deg * RAD) ** 2;
  const solved = (a) => { const l = solve3(a.N.map((row, i) => row.map((c, j) => c + (i === j ? ridge : 0))), a.r), n = norm3(l);
    return o.lever_max_m > 0 && n > o.lever_max_m ? l.map((c) => c * o.lever_max_m / n) : l; };
  const into = (a, cols, y, keep) => ({ N: a.N.map((row, i) => row.map((c, j) => keep * c + dot(cols[i], cols[j]))), r: a.r.map((c, i) => keep * c + dot(cols[i], y)), n: a.n + 1 });
  const said = (g, l) => less(turn(g, l), l);   // how far the lever l moves a point by the turn g
  const believed = (x) => (x.N[0][0] + x.N[1][1] + x.N[2][2]) / 2 > 4 * ridge;   // the turns seen (their chords, squared) add up well beyond lever_trust_deg
  let main = none(), aside = none(), doubt = false;   // doubt: the lever in use is the one the pairs kept aside say
  let offM = 0;   // the pair's own lever_off: lever_off_m if given (metres), else lever_off_rel of the point's distance (none given: 1 m)
  const L = {
    lever: [0, 0, 0], pairs: 0, cut: 0, renewed: 0, off_m: null, why: null, swapped: false,
    pair(g, y, dt, far) {
      const rv = rotvec(g), deg = norm3(rv), was = doubt;
      offM = Number.isFinite(o.lever_off_m) ? o.lever_off_m : (o.lever_off_rel > 0 ? Math.max(o.lever_off_rel * (far > 0 ? far : 1), o.lever_off_min_m ?? 0) : 0);
      L.swapped = false;
      if (!(o.lever_tau_s > 0) || !(deg >= o.lever_min_deg)) return null;
      const a = rv.map((c) => c / deg), chord = 2 * Math.sin(deg * RAD / 2), along = dot(y, a), flat = y.map((c, i) => c - along * a[i]);
      // the shortest lever that says y: across the axis, y turned the other way by half the turn and a quarter, over the chord
      const phi = -(deg * RAD / 2 + Math.PI / 2), ax = cross(a, flat), need = flat.map((c, i) => (c * Math.cos(phi) + ax[i] * Math.sin(phi)) / chord);
      L.why = o.lever_max_m > 0 && norm3(need) > o.lever_max_m ? 'far' : o.lever_front_m >= 0 && need[2] > o.lever_front_m ? 'front' : offM > 0 && Math.abs(along) > offM ? 'along' : null;
      if (L.why) { L.cut++; return L.why; }
      const cols = [[1, 0, 0], [0, 1, 0], [0, 0, 1]].map((e) => said(g, e)), keep = Math.exp(-Math.max(0, Math.min(dt, 0.2)) / o.lever_tau_s);
      L.off_m = dist(y, said(g, solved(main))); L.pairs++;
      if (offM > 0 && believed(main) && L.off_m > offM) {
        aside = into(aside, cols, y, keep); L.why = 'off';
        const other = dist(y, said(g, solved(aside))) <= offM;   // does one other lever explain the pairs kept aside (as far as this one says)
        doubt = other && aside.n >= Math.ceil(o.lever_renew_n / 2);
        if (aside.n >= o.lever_renew_n) {
          if (other) { main = aside; aside = none(); doubt = false; L.renewed++; L.why = 'renewed'; }
          else if (aside.n >= 3 * o.lever_renew_n) aside = none();   // nothing explains them: not a turn about one centre
        }
      } else { main = into(main, cols, y, keep); aside = none(); doubt = false; }
      L.lever = solved(doubt ? aside : main); L.swapped = L.why === 'renewed' ? !was : doubt !== was;
      return L.why;
    },
    /** No picture comes any more: the lever in doubt is the one the last pictures said. */
    lost() { if (doubt) { main = aside; L.renewed++; } aside = none(); doubt = false; L.lever = solved(main); },
    regrip() { const k = Math.max(0, Math.min(1, o.lever_regrip_keep)); main = { N: main.N.map((row) => row.map((c) => c * k)), r: main.r.map((c) => c * k), n: main.n }; aside = none(); doubt = false; L.lever = solved(main); },
  };
  return L;
}

/**
 * What a fusing keeper does with a sample and with an observation before it decides how much of it to take — the one
 * place for it ('fused' and 'kf' both use this): sightings(o, tilt, lever, now) ->
 *   sample(s) -> step      the sample fed to the tilt filter; the screen turned: the lever is held another way
 *   read(ob) -> null (no World: lost) | { t, at (when the picture was taken), u (gravity's up now, or null), g (the
 *                          gyro's turn since the picture, or null: as 'observed'), byUp, seen (the observation's World) }
 *                          — up for the World's Y while it agrees with the row's placement; which way gravity reads, found
 *   pair(ob, r) -> swapped the lever's pair (this picture against the oldest of the last lever_span_s, judged by the
 *                          point's distance) and the check of the gyro (explain_*); did the lever in use become another
 *   note(q, dt)            seen: gravity's up in the World's own axes is noted (ownUp); taken(t, q, u): the sighting was taken
 *   lost(), reset(), up(), seenAt, ownUp, stat, status() (the values every fusing keeper says)
 */
export function sightings(o, tilt, lever, now) {
  let olds = [], screen = null, seenAt = null;   // the reference's point and the World's turn in the pictures of the last lever_span_s: { point, q, at }; the screen's angle
  const check = { n: 0, gain: 0, gyro2: 0, blind: 0 };   // how much of the gyro's turn the pictures show (see explain_*); blind: the pictures turned, the gyro's turn between them not known
  const parts = { n: 0, up: null, gyro: null }, opposite = { n: 0 };   // of the last sightings: the part that used gravity's up, that the gyro carried; sightings in a row standing the other way up
  const stat = { used: 'none', angle_deg: null, disagree: 0, sightings: 0, by_up: 0, by_gyro: 0, sign_turned: 0 };
  const into = (key, yes) => { parts[key] = parts[key] === null ? (yes ? 1 : 0) : parts[key] + ((yes ? 1 : 0) - parts[key]) / Math.min(parts.n, o.idle_n); };
  const up = () => (tilt.up && now() - tilt.at <= o.stale_ms ? tilt.up : null);
  const S = {
    stat, up, ownUp: null,   // ownUp: gravity's up in the World's own axes, noted while seen (lost: the tilt is held to it)
    get seenAt() { return seenAt; },
    sample(s) { const step = tilt.feed(s); if (screen !== null && tilt.angle !== screen) { lever.regrip(); olds = []; } screen = tilt.angle; return step; },   // held another way: the centre may be another
    read(ob) {
      const t = now(); let u = up();
      const at = u ? Math.min(t - o.delay_ms, tilt.at) : t;   // when the picture was taken (not after the newest sample: what the gyro did since is yet to come)
      const g = u ? tilt.between(at, t) : null;    // the gyro's turn from then to now; null: not known (as 'observed')
      let vertical, asked = false;
      if (u && !ob.vertical && ob.row && !ob.lost) {   // a finder whose space knows up says so itself
        let then = g ? turn(conj(g), u) : u; const said = expectedUp(ob.row.placement, ob.right, ob.up);
        stat.angle_deg = said ? angleDeg(then, said) : null; asked = !!said;
        if (said && !(o.gravity_sign > 0 || o.gravity_sign < 0)) {   // the sign is found: sign_n in a row the other way up
          opposite.n = stat.angle_deg >= 180 - o.agree_deg ? opposite.n + 1 : 0;
          if (opposite.n >= o.sign_n) { tilt.flip(); opposite.n = 0; stat.sign_turned++; u = u.map((c) => -c); then = then.map((c) => -c); stat.angle_deg = 180 - stat.angle_deg;
            if (S.ownUp) S.ownUp = S.ownUp.map((c) => -c); }   // what was noted of up was noted the wrong way round
        }
        if (!said || stat.angle_deg <= o.agree_deg) vertical = then; else stat.disagree++;
      }
      const byUp = vertical ? worldOf(ob, vertical) : null, world = byUp ?? worldOf(ob);
      if (!world) return null;
      stat.used = byUp ? 'gravity' : 'reference';
      stat.sightings++; parts.n++; if (byUp) stat.by_up++; if (g) stat.by_gyro++;
      if (asked) into('up', !!byUp); into('gyro', !!g);
      return { t, at, u, g, byUp: !!byUp, seen: { position: world.position, quaternion: world.quaternion, scale: world.scale } };
    },
    pair(ob, { t, at, g, seen }) {
      if (!finite3(ob.point)) return false;
      olds = olds.filter((x) => at - x.at <= o.lever_span_s * 1000);
      const old = olds[0], gab = g && old && at > old.at ? tilt.between(old.at, at) : null;
      const turned = old && at > old.at ? norm3(rotvec(mulQ(old.q, conj(seen.quaternion)))) : 0;
      let swapped = false;
      if (gab) { lever.pair(gab, less(ob.point, turn(gab, old.point)), seenAt === null ? 0 : (t - seenAt) / 1000, norm3(ob.point)); swapped = lever.swapped;
        const gyro = norm3(rotvec(gab));
        if (gyro >= o.explain_min_deg) {   // the gyro's turn against the one the pictures show
          const missed = norm3(rotvec(mulQ(mulQ(gab, old.q), conj(seen.quaternion)))), a = 1 / Math.min(++check.n, o.explain_n);
          check.gain += a * (turned ** 2 - missed ** 2 - check.gain); check.gyro2 += a * (gyro ** 2 - check.gyro2);
        } }
      else if (turned >= o.explain_min_deg) check.blind++;
      olds.push({ point: ob.point, q: seen.quaternion, at });
      return swapped;
    },
    note(q, dt) { if (tilt.up) { const u = turn(conj(q), tilt.up); S.ownUp = S.ownUp ? unit(S.ownUp.map((c, i) => c + part(dt, o.gravity_tau_s) * (u[i] - c))) ?? u : u; } },
    taken(t, q, u) { if (u && !S.ownUp) S.ownUp = turn(conj(q), u); seenAt = t; },
    lost() { olds = []; lever.lost(); },
    reset() { olds = []; seenAt = null; S.ownUp = null; },
    status() {
      const e = check.n && check.gyro2 > 0 ? check.gain / check.gyro2 : null, known = parts.n >= o.idle_n / 2, low = (x) => known && x !== null && x < o.idle_part;
      return { motion: up() ? 'on' : tilt.samples ? 'stale' : 'none', ...stat, samples: tilt.samples,
        lever_m: norm3(lever.lever), lever: [...lever.lever], lever_pairs: lever.pairs, lever_cut: lever.cut, lever_renewed: lever.renewed, bias_dps: Math.hypot(...tilt.bias),
        explained: e, explain_n: check.n, unexplained: e !== null && check.n >= 20 && e < o.explain_warn,
        unchecked: check.n === 0 && check.blind >= 10, up_unused: low(parts.up), uncarried: low(parts.gyro), unstepped: tilt.samples >= 3 * o.idle_n && tilt.part < o.idle_part, stepped: tilt.stepped,
        gravity_sign: tilt.sign, rate_sign: o.rate_sign, delay_ms: o.delay_ms };
    },
  };
  return S;
}

/**
 * The default of `correct`: the part (0..1) of the difference between the estimate and an observation that is taken.
 * d = { deg, m (the difference: the turn and the step), dt (seconds since the observation before) }. How the
 * correction is shown is not decided here (see `shown` above).
 */
export function pull(o = FUSE_DEFAULTS) {
  return ({ dt }) => part(dt, o.correct_tau_s);
}

/**
 * The keeper 'fused'. fuse: the values over FUSE_DEFAULTS (the page's, or the space's); correct: see pull().
 * status() -> { motion: 'none' | 'on' | 'stale', used: 'none' | 'gravity' | 'reference' (what gave the World's up at
 *   the last sighting), angle_deg (up against the placement's tilt there), disagree (sightings where up was not used),
 *   carried (is the World being carried by the gyro now), off_deg / off_m (the last difference between the World and
 *   an observation), lever_m / lever (the centre the
 *   device is turned about: its distance from the camera, and from it to the camera in the camera's space), lever_pairs
 *   / lever_cut / lever_renewed (pairs learned from or kept aside / not learned from / times another lever was taken),
 *   explained / explain_n / unexplained (how much of the gyro's turn the pictures show, see explain_*), unchecked (the pictures turned ten times and more, the
 *   gyro's turn between them was never known), sightings / by_up / by_gyro (observations taken / whose up was gravity's / carried by the gyro's turn since the picture),
 *   up_unused / uncarried / unstepped (of the last ones, see idle_*: gravity's up not used, not carried by the gyro, the samples gave no step), stepped (samples that
 *   gave a step), gravity_sign (the one in use), sign_turned (times it was found to be the other), bias_dps (the drift taken off, its size), rejected (observations not taken, see judged), moved
 *   (lost: the phone was moved), samples, gravity_sign, rate_sign, delay_ms }
 */
export function fusedKeeper({ fuse = {}, now = () => performance.now(), correct } = {}) {
  const o = { ...FUSE_DEFAULTS, ...fuse };
  const taken = correct ?? pull(o);
  const tilt = tiltFilter(o), lever = leverLearner(o), front = sightings(o, tilt, lever, now);   // the samples and the observations, read (shared with 'kf')
  /** the place p of a thing fixed in the room, after the gyro's turn g about the centre the device is turned about */
  const carry = (g, p) => less(turn(g, plus(p, lever.lever)), lever.lever);
  let root = null, state = 'none', lostAt = 0, shakenAt = 0;
  let pose = null;           // the World now — the estimate, and what is drawn: { position, quaternion, scale } in the camera's space
  let speed = [0, 0, 0];     // how fast the World's place goes on between observations (the camera's space, metres a second)
  let last = null, inRow = 0;   // the last sighting taken: { pose (as observed), at (when its picture was taken) }
  const stat = { carried: false, off_deg: null, off_m: null, moved: false, rejected: 0 };
  const show = () => { if (pose) { put(root, pose); root.updateMatrixWorld?.(true); } };
  const forget = () => { last = null; inRow = 0; speed = [0, 0, 0]; };
  const lose = () => { state = 'held'; lostAt = now(); shakenAt = tilt.shaken_s; stat.moved = false; front.lost(); forget(); };
  /** Is the observation `to` (its picture taken at `at`) turned over or stepped away against the last one taken? */
  const turnedOver = (to, at) => {
    if (!(o.reject_deg > 0) || state !== 'tracked' || !last || at - last.at > o.judge_s * 1000) return false;
    const g = tilt.between(last.at, at);
    if (!g) return false;
    const off = norm3(rotvec(mulQ(mulQ(g, last.pose.quaternion), conj(to.quaternion)))) > o.reject_deg || dist(carry(g, last.pose.position), to.position) > o.reject_rel * norm3(to.position);
    if (!off || inRow >= o.reject_max) return false;
    inRow++; stat.rejected++;
    return true;
  };
  return {
    name: FUSED_KEEPER,
    start(r) { root = r; },
    /** carried: the World, a thing fixed in the room, is turned about the camera by the gyro's step. */
    motion(sample) {
      const step = front.sample(sample), dt = tilt.dt;
      stat.carried = !!(pose && step);
      if (!pose) return;
      if (!step) { speed = [0, 0, 0]; return; }   // the turn is not known: the World stays as it is
      pose.position = carry(step, pose.position); pose.quaternion = unitQ(mulQ(step, pose.quaternion)); speed = turn(step, speed);
      if (state === 'tracked') {
        pose.position = pose.position.map((c, i) => c - speed[i] * dt);
        front.note(pose.quaternion, dt);
      } else if (state === 'held' && tilt.up && front.ownUp) {
        const c = fromRotvec(rotvec(arc(unit(turn(pose.quaternion, front.ownUp)), tilt.up)).map((x) => x * part(dt, o.hold_tau_s)));
        pose.position = turn(c, pose.position); pose.quaternion = unitQ(mulQ(c, pose.quaternion));
      }
    },
    observe(ob) {
      if (ob.reset) { state = 'none'; pose = null; front.reset(); forget(); return; }
      const r = front.read(ob);
      if (!r) { if (state === 'tracked') lose(); return; }
      const { t, at, u, g, seen } = r;
      if (g && turnedOver(seen, at)) return;
      const swapped = front.pair(ob, r);   // the lever in use became another one with this picture
      if (!g || !pose) { pose = { ...seen }; speed = [0, 0, 0]; if (!g) front.ownUp = null; }   // no sensors: shown as observed, at once
      else {
        if (last && at > last.at && at - last.at <= o.judge_s * 1000) {   // the speed: where the last sighting would be by the turn alone, against where this one is
          const between = tilt.between(last.at, at), T = (at - last.at) / 1000;
          if (between) { const v = turn(g, carry(between, last.pose.position).map((c, i) => (c - seen.position[i]) / T)); speed = speed.map((c, i) => c + o.speed_gain * (v[i] - c)); }
        }
        const lag = (t - at) / 1000;
        const to = { position: carry(g, seen.position).map((c, i) => c - speed[i] * lag), quaternion: mulQ(g, seen.quaternion) };
        const rest = rotvec(mulQ(to.quaternion, conj(pose.quaternion)));
        stat.off_deg = norm3(rest); stat.off_m = dist(to.position, pose.position);
        const share = Math.max(0, Math.min(1, taken({ deg: stat.off_deg, m: stat.off_m, dt: front.seenAt === null ? Infinity : (t - front.seenAt) / 1000 })));
        const k = swapped ? 1 : share;   // the lever in use became another: the place is taken whole; the drift learns only the usual part
        if (state === 'tracked' && o.bias_tau_s > 0 && stat.off_deg <= o.learn_max_deg) tilt.learn(rest.map((c) => c * share / o.bias_tau_s));
        pose = { position: pose.position.map((c, i) => c + k * (to.position[i] - c)), quaternion: unitQ(mulQ(fromRotvec(rest.map((c) => c * k)), pose.quaternion)), scale: seen.scale };
      }
      front.taken(t, pose.quaternion, u);
      inRow = 0; last = { pose: seen, at }; state = 'tracked';
      show();
    },
    update() {
      show();
      if (state !== 'held') return state === 'tracked' ? TRACKED : NO_QUALITY;
      stat.moved = tilt.shaken_s - shakenAt > o.moved_s;
      return { state, held_s: Math.max(0, (now() - lostAt) / 1000), ...(stat.moved ? { moved: true } : {}) };
    },
    status() { return { ...front.status(), ...stat, carried: stat.carried && !!front.up() }; },
    stop() {},
  };
}

/**
 * The page's side: the one motion source handed to the origin, the permission, and the keeper's factory for
 * offerCamera({ keeper }). Where the browser wants to be asked, it is asked inside the visitor's first tap anywhere on
 * the page (a `click`, in the capture phase: before anything awaited, and the tap on the camera's button counts); a
 * page that starts the camera without a tap works from the observations alone until that tap. Refused, or no sensors:
 * the keeper works as 'observed'.
 * -> { keeper (a factory), source, status() (the keeper's, or null while another keeper is in use), stop() }
 */
export function offerFuse({ origin, fuse = {}, correct, env = globalThis, doc = env.document, now } = {}) {
  const source = motionSource(env);
  const off = source.on({ motion: (s) => origin.motion(s) });
  const onTap = () => { doc?.removeEventListener?.('click', onTap, true); source.ask(); };
  if (source.state === 'ask') doc?.addEventListener?.('click', onTap, true);
  return {
    keeper: () => fusedKeeper({ fuse, correct, ...(now ? { now } : {}) }),
    source,
    status: () => (origin.keeper?.name === FUSED_KEEPER ? origin.keeper.status() : null),
    stop() { off(); doc?.removeEventListener?.('click', onTap, true); },
  };
}
