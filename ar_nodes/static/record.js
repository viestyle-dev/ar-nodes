// record.js — a recording for measuring: what the image finder observed (the reference's pose in the camera's
// space), the device's turning rate and gravity (devicemotion), each with its time, kept in memory and given out as one
// JSON file. It is for choosing the numbers of the sensor fusion (how much the observation shakes, how the gyro drifts,
// how often the events come, which way the axes point); nothing here changes where the World is drawn.
//
// The form (version RECORD_VERSION) is in README.md, "Recordings". In short:
//   { format: 'ar-record', version, time: { base: 'performance.now', unit: 'ms', origin_ms, started, stopped },
//     axes: {...}, columns: { kind: [names] }, rows: [[t, kind, ...values]], counts: { kind: n }, meta: {...} }
// Rows are arrays (not objects) to keep a minute of motion events small; `columns` names their places.
//
// Three parts:
//   recorder({ now })            the rows (start, stop, add, json). No DOM, no events: a test drives it.
//   (the motion sensors: motion.js's motionSource — the page's one listener and the one ask, shared with the check)
//   offerRecord(opt)             the page's side: one button (start / stop and save), the motion asked for in the tap.
// The observations are the origin's (Origin.onObserve of origin.js: the boundary "observation"); the page connects
// the two. Not recording, nothing is kept (observe() returns at once) and the sensors are not listened to.
// Words: no sentences of its own, only keys (RECORD_TEXT); the page hands its table `text` (as the finders do).

import { motionSource } from './motion.js';
import { wordsOf } from './origin-image.js';

export const RECORD_FORMAT = 'ar-record';
export const RECORD_VERSION = 3;   // 3 (2026-12-08): the rate rows' `stamp` (the event's timeStamp), one more column at the end: a reader of 2 reads 3.
                                   // 2 (2026-12-07 D1): the `frame` rows. A reader of 1 reads 2 by skipping them

/** The places of each kind of row. t: ms on the recorder's clock (performance.now), always first. */
export const RECORD_COLUMNS = Object.freeze({
  obs: ['t', 'kind', 'target', 'ref', 'px', 'py', 'pz', 'rx', 'ry', 'rz', 'ux', 'uy', 'uz'],
  lost: ['t', 'kind', 'target'],
  rate: ['t', 'kind', 'alpha', 'beta', 'gamma', 'interval', 'stamp'],
  gravity: ['t', 'kind', 'x', 'y', 'z'],
  screen: ['t', 'kind', 'angle'],
  state: ['t', 'kind', 'state'],
  mark: ['t', 'kind', 'text'],
  frame: ['t', 'kind', 'capture', 'expected', 'media', 'presented'],
});

/** What the numbers are (written into every file, so a file explains itself). */
export const RECORD_AXES = Object.freeze({
  camera: 'obs: the reference in the camera space of the image finder (MindAR, OpenGL style): +X right of the picture, +Y up of the picture, the camera looks along -Z; metres. p: the middle of the reference\'s bottom edge, r: its right (unit), u: its up in its own plane (unit)',
  device: 'rate, gravity: the devicemotion device frame, fixed to the device in its natural orientation: +X right of the screen, +Y top of the screen, +Z out of the screen towards the viewer',
  rate: 'rotationRate alpha (about X), beta (about Y), gamma (about Z) by the specification, degrees per second as the browser gives them; interval: the event\'s interval as the browser gives it (ms by the specification; some browsers give seconds: motion.js periodMs); t: when the event arrived (several may arrive at once; their own times: motion.js sampleClock); stamp: the event\'s timeStamp as the browser gives it (ms; null: none)',
  gravity: 'accelerationIncludingGravity, m/s^2; a device at rest reads +9.8 towards up (lying face up: z = +9.8)',
  frame: 'a video frame shown to the page (requestVideoFrameCallback on the camera\'s <video>; t: when called back): capture = its captureTime, expected = expectedDisplayTime (ms, the same clock as t; null when the browser does not give it), media = mediaTime (s), presented = presentedFrames',
  screen: 'screen.orientation.angle in degrees (0: natural). The camera picture turns with the screen: v_camera = Rz(angle) v_device, while the rear camera looks along -Z of the device (12/13 checks the signs)',
});

const r6 = (v) => (Number.isFinite(v) ? Math.round(v * 1e6) / 1e6 : null);
const r3 = (v) => (Number.isFinite(v) ? Math.round(v * 1e3) / 1e3 : null);

class Recorder {
  constructor({ now = () => performance.now(), limit = 2_000_000 } = {}) {
    this.now = now; this.limit = limit;
    this.on = false; this.rows = []; this.started = null; this.stopped = null; this.meta = {}; this.dropped = 0;
    this.counts = Object.fromEntries(Object.keys(RECORD_COLUMNS).map((k) => [k, 0]));
  }

  /** Start again (what was kept before is dropped). meta: whatever the page wants in the file (user agent, URL, …). */
  start(meta = {}) {
    this.rows = []; this.dropped = 0; this.meta = { ...meta };
    for (const k in this.counts) this.counts[k] = 0;
    this.started = this.now(); this.stopped = null; this.on = true;
    return this;
  }

  stop() { if (this.on) { this.on = false; this.stopped = this.now(); } return this; }

  /** One row: kind (a key of RECORD_COLUMNS) and its values after t and kind. Not recording: nothing. -> true when kept. */
  add(kind, ...values) {
    if (!this.on || !(kind in RECORD_COLUMNS)) return false;
    if (this.rows.length >= this.limit) { this.dropped++; return false; }
    this.rows.push([r3(this.now()), kind, ...values]);
    this.counts[kind]++;
    return true;
  }

  /** An observation (Origin.onObserve): { target, ref, point, right, up } seen, or { target, lost: true }. One without the reference's own up (two points), or a reset: not kept. */
  observe(o) {
    if (!this.on || !o || o.reset || (!o.lost && !o.up)) return false;
    if (o.lost) return this.add('lost', o.target ?? -1);
    return this.add('obs', o.target ?? -1, o.ref ?? null, ...o.point.map(r6), ...o.right.map(r6), ...o.up.map(r6));
  }

  /** A sample of motion.js: a 'rate' row (alpha, beta, gamma as the browser names them) and a 'gravity' row, each when the sample has it. */
  motion(s) {
    if (!this.on || !s) return;
    const w = s.rate, g = s.gravity;
    if (w) this.add('rate', r6(w[0]), r6(w[1]), r6(w[2]), r6(s.interval), r3(s.stamp));
    if (g) this.add('gravity', r6(g[0]), r6(g[1]), r6(g[2]));
  }

  /** A frame of the camera's <video> (the metadata of requestVideoFrameCallback): a 'frame' row. */
  frame(m) {
    if (!this.on || !m) return false;
    return this.add('frame', r3(m.captureTime), r3(m.expectedDisplayTime), r6(m.mediaTime), Number.isFinite(m.presentedFrames) ? m.presentedFrames : null);
  }

  /** The file: the form of README.md, "Recordings". */
  json(more = {}) {
    const origin = globalThis.performance?.timeOrigin;
    return {
      format: RECORD_FORMAT, version: RECORD_VERSION,
      time: { base: 'performance.now', unit: 'ms', origin_ms: Number.isFinite(origin) ? r3(origin) : null, started: r3(this.started), stopped: r3(this.stopped ?? this.now()) },
      axes: RECORD_AXES, columns: RECORD_COLUMNS,
      counts: { ...this.counts }, dropped: this.dropped,
      meta: { ...this.meta, ...more },
      rows: this.rows,
    };
  }
}

export function recorder(options) { return new Recorder(options); }

/** Each frame the <video> shows, while rec records: rec.frame(metadata). -> stop(), or null when the browser has no requestVideoFrameCallback. */
export function watchFrames(video, rec) {
  if (typeof video?.requestVideoFrameCallback !== 'function') return null;
  let id = 0, on = true;
  const step = (_, m) => { if (!on) return; rec.frame(m); id = video.requestVideoFrameCallback(step); };
  id = video.requestVideoFrameCallback(step);
  return () => { on = false; video.cancelVideoFrameCallback?.(id); };
}

/** Every key this file shows (the page's table should have them all). */
export const RECORD_TEXT = Object.freeze(['record.start', 'record.stop', 'record.detail']);

/**
 * The page's side. mount: where the button goes; rec: a recorder (made here when not given); text: the page's words
 * (RECORD_TEXT); meta(): more for the file, asked at the start and again at the end (the page's); name(): the file's name; save(blob, name): how the
 * file leaves the page (default: an <a download>). One tap starts (motion asked for inside it; refused: the
 * observations are still recorded), the next stops and saves. frames(video): the camera's <video> whose frames are
 * recorded while recording (the page calls it as often as it likes; the camera may open after the start).
 * -> { rec, motion, start(), stop(), file(), detail(), frames(video) }
 */
export function offerRecord({ mount, rec = recorder(), text, meta = () => ({}), name, save, env = globalThis }) {
  const say = wordsOf(text), doc = mount.ownerDocument;
  const button = doc.createElement('button'); button.id = 'rec'; button.type = 'button'; button.textContent = say('record.start');
  button.style.cssText = 'pointer-events:auto;font:inherit;color:inherit;background:#4f2630;border:1px solid #964a5a;border-radius:6px;padding:4px 10px';
  mount.append(button);
  let detach = null, asking = Promise.resolve(''), watched = null, unwatch = null;
  const source = motionSource(env);
  const api = { rec, source, motion: '', start, stop, file, detail, button, frames };
  function frames(video) {
    if (!rec.on || !video || video === watched) return;
    unwatch?.(); watched = video; unwatch = watchFrames(video, rec);
  }
  function start() {
    if (rec.on) return asking;
    const asked = source.ask();   // first, inside the tap
    rec.start({ ...meta() });
    button.textContent = say('record.stop');
    return asking = asked.then((m) => {
      api.motion = m; rec.meta.motion = m;
      if (m === 'granted' && rec.on && !detach) detach = source.on({ motion: (s) => rec.motion(s), screen: (angle) => rec.add('screen', angle) });
      return m;
    });
  }
  function file() { return rec.json({ ...meta() }); }   // meta() again: what is known only now (the camera opened after the start)
  function stop() {
    if (!rec.on) return null;
    rec.stop(); detach?.(); detach = null; unwatch?.(); unwatch = null; watched = null;
    button.textContent = say('record.start');
    const f = file(), n = name?.() ?? `ar-record-${new Date().toISOString().replace(/[:.]/g, '-')}.json`;
    const blob = new Blob([JSON.stringify(f)], { type: 'application/json' });
    (save ?? download)(blob, n, doc);
    return f;
  }
  function detail() {
    const c = rec.counts;
    return say('record.detail', { on: rec.on ? 'on' : 'off', obs: c.obs, lost: c.lost, rate: c.rate, gravity: c.gravity, motion: api.motion || '-' });
  }
  button.addEventListener('click', () => (rec.on ? stop() : start()));
  return api;
}

function download(blob, name, doc) {
  const a = doc.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = name; a.style.display = 'none';
  doc.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
}
