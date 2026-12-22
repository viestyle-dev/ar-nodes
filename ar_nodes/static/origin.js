// origin.js — where the World is for this device: found, then kept, then put on the root.
//
// Where the World is in the real world is said by its references (the page's `space`; the rule is in
// origin-space.js and the agreement, "Coordinates"). Two kinds of parts, with two boundaries between them:
//
//   a finder    sees a reference and says so. It never gets the root.            { name, start(), update?(frame), stop() }
//                 'fixed' (here: finds nothing), 'image' (origin-image.js), 'xr-two-point' (origin-xr.js)
//        |  boundary "observation" (Origin.observe; whoever wants them too: Origin.onObserve)
//        |    seen:  { t, ref, row, point, right, up, vertical?, within?, target? }
//        |           t: ms (performance.now) when it was seen; ref: the row's id; row: the reference's row of the space;
//        |           point / right / up: the middle of the reference's bottom edge, its right and its own up, in the
//        |           finder's space (the device's; metres); vertical: up against gravity there, when that space knows
//        |           it; within: the handle of that space, when keeping needs it (an XRReferenceSpace)
//        |    lost:  { t, lost: true, target? }      the reference followed is not seen now
//        |    reset: { t, reset: true }              what was found no longer holds (it is being taken again)
//        v    The same `t` again with another row: the same sighting, read with the rows of now.
//   a keeper    decides the World's pose from the observations and is the only one that writes the root.
//                 { name, start(root), observe(o), motion?(sample), update(root, frame) -> quality, stop() }
//                 'fixed', 'observed' (here: the observation as it is; lost: the pose before stays),
//                 'tracked-space' (origin-xr.js: an XRAnchor)
//        |  boundary "the World's pose and its quality": the root, and
//        v    quality { state: 'none' (nothing to show yet) | 'tracked' | 'held' (kept without a fix), held_s }
//   the page    draws, and decides from the quality what to show (thin, a sentence): Origin.quality, Origin.onQuality.
//
// The page chooses the keeper: use(name, { keeper: factory, ... }); without it the finder's own (registerFinder's
// `keeper`), else 'observed'. A keeper that takes the motion sensors has motion(sample) (the sample of motion.js,
// in the device's frame); the page hands them in with Origin.motion. 'observed' has none: a device without sensors
// works the same.

import { worldFromReference, expectedUp } from './origin-space.js';

const finders = new Map();

/** name -> factory(options + { observe(o) }) -> a finder; keeper: the keeper's factory when the page names none. */
export function registerFinder(name, factory, { keeper } = {}) { finders.set(name, { factory, keeper }); }

export function finderNames() { return [...finders.keys()]; }

export const NO_QUALITY = Object.freeze({ state: 'none', held_s: 0 });
export const TRACKED = Object.freeze({ state: 'tracked', held_s: 0 });

/**
 * The World's pose in the finder's space from an observation (worldFromReference's answer), or null.
 * vertical: up against gravity there; without it the observation's own, else the tilt the row's `placement` says.
 */
export function worldOf(o, vertical) {
  if (!o?.row || o.lost) return null;
  const up = vertical ?? o.vertical ?? expectedUp(o.row.placement, o.right, o.up);
  return up ? worldFromReference({ point: o.point, right: o.right, up }, o.row) : null;
}

/** Write a pose { position, quaternion, scale? } to the root. Only keepers call it. */
export function put(root, { position, quaternion, scale }) {
  root.position.fromArray(position);
  root.quaternion.fromArray(quaternion);
  if (scale !== undefined) root.scale.setScalar(scale);
}

/** The fixed keeper: the origin is at `position` with `quaternion` (x, y, z, w) in the view's space. */
export function fixedKeeper({ position = [0, 0, 0], quaternion = [0, 0, 0, 1], scale = 1 } = {}) {
  return {
    name: 'fixed',
    start(root) { put(root, { position, quaternion, scale }); root.updateMatrixWorld(true); },
    observe() {},
    update() { return TRACKED; },
    stop() {},
  };
}

/** The keeper without sensors: while a reference is seen the World is where the observation says; lost, it stays. */
export function observedKeeper({ now = () => performance.now() } = {}) {
  let root = null, state = 'none', lostAt = 0;
  return {
    name: 'observed',
    start(r) { root = r; },
    observe(o) {
      if (o.reset) { state = 'none'; return; }
      const world = worldOf(o);
      if (world) { put(root, world); root.updateMatrixWorld?.(true); state = 'tracked'; }
      else if (state === 'tracked') { state = 'held'; lostAt = now(); }
    },
    update() { return state === 'held' ? { state, held_s: Math.max(0, (now() - lostAt) / 1000) } : state === 'tracked' ? TRACKED : NO_QUALITY; },
    stop() {},
  };
}

registerFinder('fixed', () => ({ name: 'fixed', start() {}, stop() {} }), { keeper: fixedKeeper });

export class Origin {
  constructor(root) {
    this.root = root;
    this.finder = null; this.keeper = null;
    this.quality = NO_QUALITY; this.tracked = false;
    this._taps = new Set(); this._watchers = new Set();
  }

  /** Swap to the finder `name` and a keeper (options.keeper, a factory; else the finder's, else 'observed'). -> the finder */
  async use(name, { keeper, ...options } = {}) {
    const entry = finders.get(name);
    if (!entry) throw new Error(`no origin finder '${name}' (known: ${finderNames().join(', ')})`);
    this.keeper?.stop(); this.finder?.stop();
    this.keeper = (keeper ?? entry.keeper ?? observedKeeper)(options);
    this.finder = entry.factory({ ...options, observe: (o) => this.observe(o) });
    this.keeper.start(this.root);
    this._quality(NO_QUALITY);
    await this.finder.start();   // nothing awaited before: a finder may need the visitor's tap (a camera, a session)
    return this.finder;
  }

  /** The boundary "observation": to the keeper, and to whoever listens. */
  observe(o) { this.keeper?.observe(o); for (const f of this._taps) f(o); }

  /** f(observation) for every observation (a recording, a check). -> off() */
  onObserve(f) { this._taps.add(f); return () => this._taps.delete(f); }

  /** Does the keeper take the motion sensors? (The page then hands the samples of motion.js to motion().) */
  get wantsMotion() { return typeof this.keeper?.motion === 'function'; }

  motion(sample) { this.keeper?.motion?.(sample); }

  /** f(quality, before) when the quality's state changes. -> off() */
  onQuality(f) { this._watchers.add(f); return () => this._watchers.delete(f); }

  /** Every frame (frame: what the parts need, e.g. an XRFrame). -> tracked (quality.state === 'tracked') */
  update(frame) {
    this.finder?.update?.(frame);
    this._quality(this.keeper?.update(this.root, frame) ?? NO_QUALITY);
    return this.tracked;
  }

  _quality(q) {
    const was = this.quality;
    this.quality = q; this.tracked = q.state === 'tracked';
    if (q.state !== was.state) for (const f of this._watchers) f(q, was);
  }
}
