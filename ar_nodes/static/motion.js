// motion.js — the one place the device's motion sensors are read: one `devicemotion` listener for the whole page,
// the permission (where the browser asks for one) asked once, and the samples handed to whoever listens (a recording, the check drawing, a keeper
// that fuses them: Origin.motion of origin.js).
//
// A sample is in the device's own frame, as the browser gives it (+X right of the screen, +Y its top, +Z out of it):
//   { t (ms, the sample's own time on performance.now's clock: sampleClock), at (ms, performance.now: when it arrived),
//     stamp (the event's timeStamp as the browser gives it, or null — kept for the records, not used), rate: [x, y, z] | null (degrees a second about the device's X, Y, Z: rotationRate's
//     alpha, beta, gamma by the specification: W3C Device Orientation and Motion — not the order of deviceorientation's angles), gravity: [x, y, z] | null (accelerationIncludingGravity, m/s^2; points up at rest),
//     interval (the event's, as the browser gives it: periodMs) | null, angle (screen.orientation.angle, degrees) }
// Nothing here knows a model of device, and a device without the sensors simply gives no samples.

const sources = new WeakMap();
const finite3 = (v) => Array.isArray(v) && v.length === 3 && v.every(Number.isFinite);
/**
 * The time between two samples in milliseconds, from an event's `interval`. The specification says milliseconds; some
 * browsers give seconds (0.0167). Told by the value, not by a name: no motion sensor gives a sample less often than
 * once a second or more often than once a millisecond, so a value under 1 is seconds. -> ms, or null: not known.
 */
export function periodMs(interval) {
  return Number.isFinite(interval) && interval > 0 ? (interval < 1 ? interval * 1000 : interval) : null;
}

/**
 * The samples' own times: sampleClock({ late_ms, once_ms }) -> (arrived, interval) -> t (both ms, the same clock).
 * A browser whose page is busy hands several samples at once, each taken one period (periodMs(interval)) after the one
 * before; taken as arriving, all but one would have no time to turn in. So:
 *   with the one before (less than `once_ms` after it: handed in the same go, not read anew by a timer catching up):
 *     taken one period after that one's own time;
 *   in time (up to a period and a half after the one before): taken when it arrived;
 *   late: where late samples have been the first of several (more than half of the last ones were followed at once:
 *     learned from the arrivals alone, no name of a device), taken one period after the arrival of the one before (the
 *     last of what came then was the newest); else (a source that reads the sensor when it gets to it) when it arrived.
 * Never later than its arrival, never more than `late_ms` before it (the sensor had stopped: the gap stays a gap). No
 * period known: the arrival. The one place this is written: the page's source and the tools that read a record call it.
 */
export function sampleClock({ late_ms = 250, once_ms = 2 } = {}) {
  let at = null, t = null, late = false, several = 0;   // the one before: when it arrived, its own time, was it late; the part of the late ones followed at once
  return (arrived, interval) => {
    const p = periodMs(interval);
    let own = arrived, was = false;
    if (p !== null && at !== null && arrived >= at) {
      const gap = arrived - at, follows = gap < once_ms;
      if (late) several += ((follows ? 1 : 0) - several) / 8;
      was = gap > 1.5 * p;
      own = Math.max(arrived - late_ms, Math.min(arrived, follows ? t + p : was && several > 0.5 ? at + p : arrived));
    }
    at = arrived; t = own; late = was;
    return own;
  };
}

const pick = (o, keys) => (o && keys.some((k) => o[k] != null) ? keys.map((k) => o[k] ?? null) : null);

/**
 * The page's one source (the same object for the same `env`, the window).
 * -> { state: 'no-api' | 'ask' | 'granted' | 'denied' | 'error:<name>', ask(), on(sub), angle(), listeners, subscribers }
 *   ask(): where DeviceMotionEvent.requestPermission exists it is called with nothing awaited before — call ask()
 *          inside a `click`, before any await. Asked once however many call it. -> Promise<state>
 *   on({ motion(sample), screen(angle) }) -> off(). screen() is called at once and when the screen turns. The window is
 *          listened to only while someone is on (one listener, whatever the number of subscribers).
 */
export function motionSource(env = globalThis, { now = () => performance.now() } = {}) {
  if (sources.has(env)) return sources.get(env);
  const D = env.DeviceMotionEvent, so = env.screen?.orientation, subs = new Set(), clock = sampleClock();
  let asking = null, on = false;
  const angle = () => (Number.isFinite(so?.angle) ? so.angle : Number.isFinite(env.orientation) ? Number(env.orientation) : 0);
  const onMotion = (e) => {
    const at = now();
    const s = { t: clock(at, e.interval), at, stamp: Number.isFinite(e.timeStamp) ? e.timeStamp : null, rate: pick(e.rotationRate, ['alpha', 'beta', 'gamma']), gravity: pick(e.accelerationIncludingGravity, ['x', 'y', 'z']), interval: e.interval ?? null, angle: angle() };
    for (const sub of subs) sub.motion?.(s);
  };
  const onTurn = () => { for (const sub of subs) sub.screen?.(angle()); };
  const api = {
    state: !D ? 'no-api' : typeof D.requestPermission === 'function' ? 'ask' : 'granted', angle,
    get listeners() { return on ? 1 : 0; }, get subscribers() { return subs.size; },
    ask() {
      if (api.state === 'no-api' || typeof D.requestPermission !== 'function') return Promise.resolve(api.state);
      if (asking) return asking;
      let p;
      try { p = Promise.resolve(D.requestPermission()); } catch (e) { p = Promise.reject(e); }
      return asking = p.then((s) => (api.state = s === 'granted' ? 'granted' : 'denied'), (e) => { asking = null; return api.state = `error:${e?.name ?? 'Error'}`; });
    },
    on(sub) {
      subs.add(sub);
      if (!on) { on = true; env.addEventListener('devicemotion', onMotion); so?.addEventListener?.('change', onTurn); }
      sub.screen?.(angle());
      return () => {
        subs.delete(sub);
        if (!subs.size && on) { on = false; env.removeEventListener('devicemotion', onMotion); so?.removeEventListener?.('change', onTurn); }
      };
    },
  };
  sources.set(env, api);
  return api;
}

/**
 * A vector of the device's frame (a sample's `gravity` or `rate`) in the camera's space (the image finder's: +X right
 * of the picture, +Y its top, looking along -Z): the camera's space is the device frame turned about Z by the screen's
 * `angle`. The one place this is written. -> [x, y, z], or null: no usable numbers.
 */
export function cameraVec(v, angle) {
  if (!finite3(v)) return null;
  const a = (Number.isFinite(angle) ? angle : 0) * Math.PI / 180, c = Math.cos(a), s = Math.sin(a);
  return [c * v[0] - s * v[1], s * v[0] + c * v[1], v[2]];
}

/**
 * Up against gravity in the camera's space, from a sample's `gravity` (device frame) and the screen's `angle`
 * (cameraVec). -> a unit vector, or null: no usable numbers, or |gravity| outside min..max (m/s^2; the device is
 * being moved).
 */
export function cameraUp(gravity, angle, { min = 0, max = Infinity } = {}) {
  const v = cameraVec(gravity, angle);
  if (!v) return null;
  const g = Math.hypot(...v);
  if (!(g > 1e-12) || !(g >= min && g <= max)) return null;
  return [v[0] / g, v[1] / g, v[2] / g];
}
