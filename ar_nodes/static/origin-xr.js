// origin-xr.js — the origin finder for an immersive WebXR session: 'xr-two-point'.
//
// It starts an immersive-ar session ('local-floor'; 'anchors' asked for; 'hit-test' and 'hand-tracking' optional),
// lets the wearer take a reference's two bottom corners with the controller's tip — A, the bottom-left, then B, the
// bottom-right — and hands what they say on as one observation (origin.js, the boundary "observation"). The
// finder never gets the root. The keeper 'tracked-space' (spaceKeeper, below) works out the World's pose, keeps it
// with an XRAnchor and writes the root's pose from the anchor's every frame. Taking the points again deletes the
// anchor before. No persistent anchor is made.
// The references come from the page as `space` (the page's `space`, version 2: origin-space.js). Which one
// was taken is decided by the length between the two points (the row with the nearest `width_m`); that row's place
// in the World and its scale put the World.
// The anchor is made at the reference itself (the middle of its bottom edge, turned as its level frame), not at the
// World's origin: the World is drawn from it by an offset (in_world, world_scale). When the page's `space` changes
// (another object from space()), the World is put again from the two points already taken, without taking them
// again: the anchor stays, the offset (and the row) are worked out anew.
// What the wearer reads out after taking: the length between the points (the width) and the height of the bottom
// edge above the floor (local-floor's y of the middle of AB).
//
// Three parts, from the inside out:
//   xrSupport()            can this page start immersive-ar at all? (secure page, navigator.xr, isSessionSupported)
//   xrTwoPointFinder(opt)  the finder (the shape origin.js asks for). It knows WebXR, not three.js and not the DOM;
//                          `bind(session)` gives it the reference space, so a test can hand it made-up objects.
//   offerAr(opt)           the page's side: a button (xr.enter) only where xrSupport() says yes, three.js's
//                          renderer.xr, and what the wearer sees while taking the points (xrGuide).
// A page without WebXR never needs this file: it loads it only when navigator.xr is there, and stays on 'fixed'.

import { originFromTwoPoints, referenceFromTwoPoints, likelySwapped, anchorPose, fromAnchor } from './origin-math.js';
import { worldOf, put, NO_QUALITY, TRACKED } from './origin.js';
import { refOutline } from './outline.js';
import { wordsOf } from './origin-image.js';   // the one lookup of the page's words (no MindAR is loaded by this)

export const XR_FINDER = 'xr-two-point';

/** -> { ok, reason }. `env`: the window (isSecureContext, navigator). */
export async function xrSupport(env = globalThis) {
  if (!env.isSecureContext) return { ok: false, reason: 'not a secure page (https or localhost)' };
  const xr = env.navigator?.xr;
  if (!xr || typeof xr.isSessionSupported !== 'function') return { ok: false, reason: 'no navigator.xr' };
  try {
    if (!(await xr.isSessionSupported('immersive-ar'))) return { ok: false, reason: 'immersive-ar is not supported' };
  } catch (e) {
    return { ok: false, reason: `isSessionSupported failed: ${e?.message ?? e}` };
  }
  return { ok: true, reason: '' };
}

/**
 * What the session is asked for. anchors: 'optional' (the default: the session still starts where anchors are not
 * there, and the origin then stays where it was put in the local-floor space) or 'required'.
 */
export function sessionInit({ anchors = 'optional' } = {}) {
  return anchors === 'required'
    ? { requiredFeatures: ['local-floor', 'anchors'], optionalFeatures: ['hit-test', 'hand-tracking'] }
    : { requiredFeatures: ['local-floor'], optionalFeatures: ['anchors', 'hit-test', 'hand-tracking'] };
}

const xyz = (p) => [p.x, p.y, p.z];

class XrTwoPointFinder {
  constructor({
    xr = globalThis.navigator?.xr,
    bind,                      // async (session) -> the XRReferenceSpace ('local-floor') the World is drawn in
    space,                     // () -> the references (`space`, version 2); the page gives it
    anchors = 'optional',
    tipOffset = [0, 0, 0],     // the tip, in the controller's target-ray space (metres); [0,0,0] is the ray's start
    holdS = 1.0,               // squeeze held this long takes the points again
    observe = () => {},        // (observation) -> nothing: the boundary "observation" (Origin.observe)
    onState = () => {}, onFrame = () => {},
    now = () => performance.now() / 1000,
  } = {}) {
    Object.assign(this, { xr, bind, references: space, anchorsWanted: anchors, tipOffset, holdS, observe, onState, onFrame, now });
    this.name = XR_FINDER;
    this.state = 'idle';       // idle -> point-a -> point-b -> kept (-> point-a when taken again)
    this.session = null; this.space = null; this.features = null;   // space: the XRReferenceSpace (the references' `space` is this.references())
    this.points = [];          // taken so far, in the reference space
    this.origin = null;        // what originFromTwoPoints gave
    this.used = null;          // the `space` object the origin was worked out from (another one: put again)
    this.shown = 0;            // counts the trigger pulls while kept (the guide shows the numbers again)
    this.swapped = false;      // the hint: taken from the far side?
    this.tips = [];            // the tips this frame (for drawing)
    this.note = '';
    this.takenAt = 0; this._squeeze = new Map();
    this._onSelect = (e) => this._select(e);
    this._onSqueezeStart = (e) => this._squeeze.set(e.inputSource, this.now());
    this._onSqueezeEnd = (e) => {
      const t = this._squeeze.get(e.inputSource); this._squeeze.delete(e.inputSource);
      if (t !== undefined && this.now() - t >= this.holdS) this.retake();
    };
  }

  async start() {
    if (typeof this.references !== 'function') throw new Error('ar-nodes: the XR finder needs space from the page');
    // first thing, with nothing awaited before: the request needs the user's click
    const session = await this.xr.requestSession('immersive-ar', sessionInit({ anchors: this.anchorsWanted }));
    this.session = session;
    this.features = session.enabledFeatures ? [...session.enabledFeatures] : null; // null: the browser does not say
    session.addEventListener('select', this._onSelect);
    session.addEventListener('squeezestart', this._onSqueezeStart);
    session.addEventListener('squeezeend', this._onSqueezeEnd);
    try {
      this.space = await this.bind(session);
    } catch (e) {
      this.stop();
      throw e;
    }
    this._set('point-a');
  }

  /** Every frame, with the XRFrame: the tips, and the World again when the page's space changed. */
  update(frame) {
    if (!this.session || !this.space || !frame) return;
    this.tips = [];
    for (const source of this.session.inputSources ?? []) {
      const tip = this._tip(frame, source);
      if (tip) this.tips.push(tip);
    }
    if (this.origin) {
      const refs = this.references();
      if (refs !== this.used) this._again(refs);
    }
    this.onFrame(frame, this);
  }

  /** Take the two points again: what was found no longer holds (the keeper forgets it). */
  retake() {
    if (!this.session) return;
    this.points = []; this.origin = null; this.used = null; this.swapped = false; this.note = '';
    this.observe({ t: this.now() * 1000, reset: true });
    this._set('point-a');
  }

  stop() {
    const session = this.session;
    this.session = null; this.space = null; this.origin = null; this.points = []; this.tips = [];
    if (session) {
      session.removeEventListener('select', this._onSelect);
      session.removeEventListener('squeezestart', this._onSqueezeStart);
      session.removeEventListener('squeezeend', this._onSqueezeEnd);
      Promise.resolve().then(() => session.end()).catch(() => {}); // already ended: nothing to do
    }
    this._set('idle');
  }

  /** One line for a status display. hold: the keeper (its anchor is said too). */
  status(hold) {
    const o = this.origin, m = this.measured();
    return this.state + (hold?.anchor ? ' anchor' : o ? ` no-anchor${hold?.anchorNote ? ` (${hold.anchorNote})` : ''}` : '') +
      (m ? ` edge ${(m.width * 100).toFixed(1)}cm bottom ${(m.bottom * 100).toFixed(1)}cm ref ${m.ref}` : '') + (this.swapped ? ' swapped?' : '');
  }

  /**
   * What the two points measured, for reading out: -> { width (m, the length between them), bottom (m, the height of
   * the middle of AB above the floor), rise (m, B.y - A.y), ref (the id of the row chosen), refWidth (its width_m) }
   * or null before they are taken.
   */
  measured() {
    const o = this.origin;
    return o ? { width: o.edge, bottom: o.point[1], rise: o.rise, ref: o.ref.id ?? '', refWidth: o.ref.width_m } : null;
  }

  /** The points taken, read with the `space` now, said as an observation (the same `t` for the same points). false: nothing usable. */
  _put(refs) {
    const origin = originFromTwoPoints(this.points[0], this.points[1], refs);
    if (!origin) return false;
    this.origin = origin; this.used = refs;
    const found = referenceFromTwoPoints(this.points[0], this.points[1]);
    this.observe({ t: this.takenAt, ref: origin.ref.id ?? null, row: origin.ref, point: found.point, right: found.right, up: null, vertical: found.up, within: this.space });
    return true;
  }

  /** The `space` changed: the World again from the same two points (the anchor is kept). */
  _again(refs) {
    if (!this._put(refs)) { this.used = refs; this.note = 'xr.why.no-reference'; }   // the World stays as it was
    else this.note = '';
    this.onState(this.state, this);
  }

  _set(state) { this.state = state; this.onState(state, this); }

  _tip(frame, source) {
    if (source.hand && typeof frame.getJointPose === 'function') {
      const joint = source.hand.get('index-finger-tip');
      const pose = joint && frame.getJointPose(joint, this.space);
      return pose ? xyz(pose.transform.position) : null;
    }
    if (source.targetRayMode !== 'tracked-pointer' || !source.targetRaySpace) return null;
    const pose = frame.getPose(source.targetRaySpace, this.space);
    if (!pose) return null;
    const m = pose.transform.matrix, [x, y, z] = this.tipOffset;
    return [m[12] + m[0] * x + m[4] * y + m[8] * z, m[13] + m[1] * x + m[5] * y + m[9] * z, m[14] + m[2] * x + m[6] * y + m[10] * z];
  }

  _select(e) {
    if (this.state === 'kept') { this.shown++; this.onState(this.state, this); return; }   // show the numbers again
    if (this.state !== 'point-a' && this.state !== 'point-b') return;
    const tip = this._tip(e.frame, e.inputSource);
    if (!tip) { this.note = 'xr.why.untracked'; this.onState(this.state, this); return; }
    if (this.state === 'point-a') {
      this.points = [tip]; this.note = '';
      return this._set('point-b');
    }
    const first = this.points[0];
    this.points = [first, tip]; this.takenAt = this.now() * 1000;
    if (!this._put(this.references())) {   // no direction, or no reference in the space
      this.points = [first];
      this.note = referenceFromTwoPoints(first, tip) ? 'xr.why.no-reference' : 'xr.why.too-close';
      this.onState(this.state, this); return;
    }
    this.note = '';
    const head = e.frame.getViewerPose?.(this.space);
    this.swapped = head ? likelySwapped(this.origin, xyz(head.transform.position)) : false;
    this._set('kept');
  }

}

/** The finder's factory: registerFinder(XR_FINDER, xrTwoPointFinder). */
export function xrTwoPointFinder(options) { return new XrTwoPointFinder(options); }

export const SPACE_KEEPER = 'tracked-space';

/**
 * The keeper for a device that tracks its own space (WebXR): the World from the observation (worldOf), an XRAnchor made
 * at the reference itself in the next frame, and the root from the anchor's pose every frame. Where anchors are not
 * there the World stays where it was put in the observation's space. The same sighting again (the same `t`, another
 * row): the anchor stays, only the offset from it is worked out anew. A reset deletes the anchor.
 * -> a keeper, with `anchor` and `anchorNote` (why there is none) for a status display.
 */
export function spaceKeeper({
  makeTransform = (p, q) => new XRRigidTransform({ x: p[0], y: p[1], z: p[2], w: 1 }, { x: q[0], y: q[1], z: q[2], w: q[3] }),
  onChange = () => {}, clock = () => performance.now(),
} = {}) {
  let root = null, world = null, offset = null, at = null, seenAt = null, within = null, pending = false, serial = 0, lostAt = null;
  const k = { name: SPACE_KEEPER, anchor: null, anchorNote: '', start(r) { root = r; }, observe, update, stop: drop };
  function drop() {
    serial++; pending = false;   // an anchor still being made is deleted when it comes
    if (k.anchor) { try { k.anchor.delete(); } catch { /* gone with the session */ } }
    k.anchor = null; k.anchorNote = '';
  }
  function observe(o) {
    if (o.reset) { drop(); world = null; seenAt = null; return; }
    const w = worldOf(o);
    if (!w) return;
    const a = anchorPose({ ...w, point: o.point });
    world = w; offset = a.offset; within = o.within;
    if (o.t !== seenAt) { drop(); seenAt = o.t; at = a.anchor; pending = true; }   // the anchor's pose: from the sighting only, the same for every row
    put(root, w);
  }
  function make(frame) {
    if (typeof frame.createAnchor !== 'function') { k.anchorNote = 'no anchors here'; return; }
    const mine = serial;
    let made;
    try { made = frame.createAnchor(makeTransform(at.position, at.quaternion), within); } catch (e) { k.anchorNote = String(e?.message ?? e); onChange(k); return; }
    Promise.resolve(made).then((anchor) => {
      if (mine !== serial) { try { anchor.delete(); } catch { /* gone */ } return; }
      k.anchor = anchor; k.anchorNote = ''; onChange(k);
    }, (e) => { if (mine === serial) { k.anchorNote = String(e?.message ?? e); onChange(k); } });
  }
  function update(r, frame) {
    if (!world) return NO_QUALITY;
    if (frame && pending) { pending = false; make(frame); }
    if (frame && k.anchor) {
      const known = !frame.trackedAnchors || frame.trackedAnchors.has(k.anchor);
      const pose = known ? frame.getPose(k.anchor.anchorSpace, within) : null;
      if (pose) {
        const { position: p, orientation: q } = pose.transform;
        put(r, fromAnchor([p.x, p.y, p.z], [q.x, q.y, q.z, q.w], offset));
      }
      else frame = null;   // the anchor is lost for now: the root stays where it was
    }
    if (!frame) { lostAt ??= clock(); return { state: 'held', held_s: (clock() - lostAt) / 1000 }; }
    lostAt = null;
    return TRACKED;
  }
  return k;
}

const SAY = { 'point-a': 'xr.point-a', 'point-b': 'xr.point-b' };

/**
 * Every key this file shows (the page's table should have them all). {say}, {note}, {edge}, {size}, {height}, {ref}
 * are filled in.
 */
export const XR_TEXT = Object.freeze(['xr.enter', 'xr.leave', 'xr.point-a', 'xr.point-b', 'xr.noted', 'xr.swapped', 'xr.kept', 'xr.kept-no-anchor', 'xr.why.untracked', 'xr.why.too-close', 'xr.why.no-reference']);

/**
 * What the wearer sees: a small ball at each tip, a dot at each taken point, the outline of the reference that was
 * taken, where its row says it is in the World (its bottom edge thicker), and one line of text near the hand.
 * Everything is under 1 cm thick.
 */
export function xrGuide(THREE, { scene, root, finder, hold = () => null, text, showS = 8 }) {
  const words = wordsOf(text);
  const mat = (color) => new THREE.MeshBasicMaterial({ color });
  const group = new THREE.Group(); group.name = 'ar:xr-guide'; scene.add(group);
  const ball = new THREE.SphereGeometry(0.005, 12, 8);
  const tips = [0, 1].map(() => { const m = new THREE.Mesh(ball, mat(0xffe066)); m.visible = false; group.add(m); return m; });
  const dots = [0xff5a5a, 0x5aa0ff].map((c) => { const m = new THREE.Mesh(ball, mat(c)); m.visible = false; group.add(m); return m; });
  const outline = new THREE.Group(); outline.name = 'ar:xr-outline'; outline.visible = false; root.add(outline);
  const box = new THREE.BoxGeometry(1, 1, 1);
  let drawn = null;
  function drawOutline(ref) {   // in the World (the root's own units): the row's corners, bars of real thickness (outline.js)
    for (const m of outline.children) m.material.dispose();
    outline.clear();
    refOutline(THREE, ref, outline, { box });
    drawn = ref;
  }
  const canvas = document.createElement('canvas'); canvas.width = 1024; canvas.height = 128;
  const texture = new THREE.CanvasTexture(canvas);
  const label = new THREE.Sprite(new THREE.SpriteMaterial({ map: texture, depthTest: false, transparent: true }));
  label.scale.set(0.4, 0.05, 1); label.renderOrder = 10; group.add(label);
  let said = null, keptAt = null, seen = null;   // seen: the origin and the pull count the line was shown for
  function say(text) {
    if (text === said) return;
    said = text;
    const g = canvas.getContext('2d');
    g.clearRect(0, 0, canvas.width, canvas.height);
    g.fillStyle = 'rgba(10,12,20,.8)'; g.fillRect(0, 0, canvas.width, canvas.height);
    g.fillStyle = '#fff'; g.font = '48px system-ui, sans-serif'; g.textBaseline = 'middle';
    g.fillText(text, 24, canvas.height / 2, canvas.width - 48);
    texture.needsUpdate = true;
  }
  return {
    group, outline,
    update(frame, time = performance.now() / 1000) {
      tips.forEach((m, i) => { const p = finder.tips[i]; m.visible = !!p && finder.state !== 'kept'; if (p) m.position.fromArray(p); });
      dots.forEach((m, i) => { const p = finder.points[i]; m.visible = !!p; if (p) m.position.fromArray(p); });
      const ref = finder.origin?.ref;
      if (ref && ref !== drawn) drawOutline(ref);
      outline.visible = finder.state === 'kept';
      let text = SAY[finder.state] ? words(SAY[finder.state]) : '';
      if (finder.note) text = words('xr.noted', { say: text, note: words(finder.note) });
      if (finder.state === 'kept') {
        // shown for showS seconds after the points are taken, after the World is put again (another space), and
        // after each pull of the trigger: the width and the height are for reading out
        const now = `${finder.shown}`;
        if (keptAt === null || seen?.origin !== finder.origin || seen?.shown !== now) { keptAt = time; seen = { origin: finder.origin, shown: now }; }
        const m = finder.measured(), cm = (v) => (v * 100).toFixed(1);
        text = finder.swapped ? words('xr.swapped')
          : words(hold()?.anchor ? 'xr.kept' : 'xr.kept-no-anchor', { edge: cm(m.width), height: cm(m.bottom), size: cm(m.refWidth), ref: m.ref });
        if (finder.note) text = words('xr.noted', { say: text, note: words(finder.note) });
        label.visible = finder.swapped || time - keptAt < showS;
      } else { keptAt = null; seen = null; label.visible = text !== ''; }
      say(text);
      // the text goes above the first tip; with no tip tracked, 0.7 m in front of the head
      const tip = finder.tips[0];
      if (tip) label.position.set(tip[0], tip[1] + 0.09, tip[2]);
      else {
        const head = frame?.getViewerPose?.(finder.space)?.transform.matrix;
        if (head) label.position.set(head[12] - head[8] * 0.7, head[13] - head[9] * 0.7, head[14] - head[10] * 0.7);
      }
    },
    dispose() {
      scene.remove(group); root.remove(outline);
      ball.dispose(); box.dispose(); texture.dispose(); label.material.dispose();
      for (const m of [...tips, ...dots, ...outline.children]) m.material.dispose();
    },
  };
}

/**
 * The page's side. Where immersive-ar can start, a button is put on the page; elsewhere nothing is shown.
 *   THREE, renderer, scene, camera, root: the page's three.js objects (root: the World)
 *   origin, registerFinder: from origin.js (the page's copy of it)
 *   space: () -> the references (the page's `space`);  tipOffset: [x,y,z] or nothing;  onPresent(on): hide / show what is only for a flat screen
 *   text: the page's words (key -> sentence, XR_TEXT); without it the keys are shown
 *   keeper: the keeper's factory the page chose (optional; none: spaceKeeper). The World is shown once the keeper has it (the quality).
 * -> { support, button, finder, presenting, status(), enter(), leave(), retake() }
 */
export async function offerAr({ THREE, renderer, scene, camera, root, origin, registerFinder, space, tipOffset, text, keeper, onPresent = () => {}, parent = document.body, env = globalThis }) {
  const support = await xrSupport(env);
  const api = { support, button: null, finder: null, guide: null, presenting: false, error: null,
    status: () => (api.presenting ? api.finder.status(origin.keeper) : support.ok ? 'ready' : `off (${support.reason})`),
    enter, leave, retake: () => api.finder?.retake() };
  if (!support.ok) return api;
  registerFinder(XR_FINDER, xrTwoPointFinder, { keeper: spaceKeeper });
  const show = () => { if (api.presenting) root.visible = origin.quality.state !== 'none'; };   // nothing of the World before the keeper has it
  origin.onQuality(show);
  const button = api.button = document.createElement('button');
  button.id = 'ar-start'; button.type = 'button';
  button.style.cssText = 'position:fixed;right:16px;bottom:16px;z-index:5;padding:14px 22px;font:600 16px system-ui,sans-serif;color:#fff;background:#3558d6;border:0;border-radius:10px;cursor:pointer';
  const words = wordsOf(text);
  const label = () => { button.textContent = words(api.presenting ? 'xr.leave' : 'xr.enter'); };
  label();
  button.addEventListener('click', () => (api.presenting ? leave() : enter()));
  parent.appendChild(button);
  let saved = null;

  async function enter() {
    if (api.presenting) return;
    api.error = null;
    saved = { visible: root.visible, background: scene.background, position: camera.position.clone(), quaternion: camera.quaternion.clone(), fov: camera.fov };
    const bind = async (session) => {
      session.addEventListener('end', leave); // the session was ended from outside (the device's own button)
      renderer.xr.enabled = true;
      renderer.xr.setReferenceSpaceType('local-floor');
      await renderer.xr.setSession(session);
      return renderer.xr.getReferenceSpace();
    };
    try {
      // no await before this call: the session request inside needs this click
      const using = origin.use(XR_FINDER, { xr: env.navigator.xr, bind, space, ...(tipOffset ? { tipOffset } : {}), ...(keeper ? { keeper } : {}), onFrame: (frame) => api.guide?.update(frame) });
      api.finder = await using;
    } catch (e) {
      api.error = e; console.warn('ar-nodes: AR did not start:', e);
      button.title = String(e?.message ?? e);
      await origin.use('fixed');
      return;
    }
    api.presenting = true; show();
    scene.background = null; // the room shows through
    api.guide = xrGuide(THREE, { scene, root, finder: api.finder, hold: () => origin.keeper, text });
    onPresent(true); label();
  }

  async function leave() {
    if (!api.presenting) return;
    api.presenting = false;
    api.guide?.dispose(); api.guide = null;
    await origin.use('fixed'); // stops the finder (ends the session, deletes the anchor) and puts the root back
    renderer.xr.enabled = false; root.visible = saved.visible;
    scene.background = saved.background;
    camera.position.copy(saved.position); camera.quaternion.copy(saved.quaternion); camera.scale.set(1, 1, 1); camera.fov = saved.fov;
    onPresent(false); label();
    env.dispatchEvent?.(new Event('resize')); // the page sets its size and lens again
  }
  return api;
}
