// origin-image.js — the origin finder for a device with a camera: 'image'. The camera's picture goes behind the
// canvas, MindAR (image tracking, MIT, static/vendor/mind-ar-1.2.5/) follows the references' pictures, and each
// picture it finds is handed on as an observation (origin.js, the boundary "observation"): the reference in the
// camera's space. The finder never gets the root; the keeper the page chose puts the World.
//
// The references come from the page as `space` (the page's `space`, version 2: origin-space.js and the
// agreement, "Coordinates"). The tracking data is the `image.data` of the space's rows; the picture MindAR finds (its number
// in the data) chooses the row (`image.target`), and the row's width, place in the World and scale put the World.
// Which way is up is the keeper's to say (without sensors: the row's `placement`, the tilt the reference should have).
// The camera's vertical field of view: the page may give `vfov` (a number or () -> a number: this device's own value);
// without it, the space's `camera_vfov_deg` (cameraVfovDeg); without both, MindAR's own 45 stays. MindAR's Controller
// is given it before the tracking data is read (fixMindarFov), so finding the picture and drawing use one value; when
// the value changes (the space came again, or the page's value changed) a Controller is made again with it.
// The camera's picture: the finder asks for the back camera at CAMERA_ASK (1280 × 720 at 30 frames a second, all
// `ideal`, so a device gives its nearest and never refuses), or at the page's `capture` ({ width, height, fps }, also
// `ideal`). A device that refuses anyway (OverconstrainedError, a TypeError for the constraints) is asked again the way
// before (CAMERA_PLAIN: the back camera, nothing more). What the device gave (track.getSettings()) is `finder.got`.
// The size is chosen once, when the camera is opened; a turned device changes the picture's size and the Controller is
// made again for it (as before).
//
// Three parts, from the inside out:
//   imageSupport()      can this page ask for a camera at all? (a secure page, navigator.mediaDevices.getUserMedia)
//   imageFinder(opt)    the finder (the shape origin.js asks for). It knows MindAR's Controller, not three.js and
//                       not the DOM: the camera, the <video> and MindAR itself are handed in, so a test hands it fakes.
//   offerCamera(opt)    the page's side: a button (camera.offer), the <video> behind the canvas, the drawing camera
//                       matched to the picture, the canvas made thin and a sentence shown while the World is only held (the quality), and the reason on the
//                       page when the camera cannot be used (the origin then stays, or goes back to, 'fixed').
// Only MindAR's Controller is used (mindar-image.prod.js). Its three.js wrapper (mindar-image-three.prod.js) imports
// `sRGBEncoding`, which three.js 0.187 no longer has, and would bring its own renderer; what it does besides — the
// target's matrix to a pose, the field of view — is in origin-image-math.js.
// MindAR (2.2 MB, about 370 KB gzip) and the tracking data are fetched only when the finder starts.
//
// Words: the finders hold no sentences of their own, only keys (IMAGE_TEXT here, XR_TEXT in origin-xr.js). The
// page hands a table `text` (key -> sentence; '{name}' is filled in); without the table, or without the key in it,
// the key itself is shown. The workspace owns the table (README.md, "Words").

import { referenceFromTarget, cameraFovDeg, fixMindarFov } from './origin-image-math.js';
import { imageData, refByTarget, cameraVfovDeg } from './origin-space.js';

export const IMAGE_FINDER = 'image';
export const MINDAR = './vendor/mind-ar-1.2.5/mindar-image.prod.js';

/** text (key -> sentence, '{name}' filled from vars) -> say(key, vars). No table, or no such key: the key itself. */
export function wordsOf(text) {
  return (key, vars) => {
    const s = text?.[key];
    if (typeof s !== 'string') return key;
    return vars ? s.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k]) : m)) : s;
  };
}

/** What the finder asks the camera for when the page names nothing (README.md, "Camera size"). */
export const CAMERA_ASK = Object.freeze({ width: 1280, height: 720, fps: 30 });
/** The ask before U2, and the one a device that refuses the size is asked again with. */
export const CAMERA_PLAIN = Object.freeze({ facingMode: 'environment' });

/** { width, height, fps } (the page's, else CAMERA_ASK; a value not above 0 is left out) -> the video constraints, all `ideal`. */
export function cameraConstraints(want) {
  const w = want ?? CAMERA_ASK, video = { ...CAMERA_PLAIN };
  const ideal = (v) => (Number(v) > 0 ? { ideal: Number(v) } : undefined);
  for (const [k, v] of [['width', w.width], ['height', w.height], ['frameRate', w.fps]]) if (ideal(v)) video[k] = ideal(v);
  return video;
}

const REFUSED = new Set(['OverconstrainedError', 'ConstraintNotSatisfiedError', 'TypeError']);

/** getStream(constraints) asked with `video` first; when the device refuses those constraints, once more with CAMERA_PLAIN.
 *  Called with nothing awaited before, so the first ask is inside the visitor's tap. -> Promise<{ stream, asked, fellBack }> */
export function openCamera(getStream, video) {
  const ask = (v) => { try { return Promise.resolve(getStream({ audio: false, video: v })); } catch (e) { return Promise.reject(e); } };
  return ask(video).then((stream) => ({ stream, asked: video, fellBack: null }),
    (e) => (REFUSED.has(e?.name) ? ask(CAMERA_PLAIN).then((stream) => ({ stream, asked: CAMERA_PLAIN, fellBack: e.name })) : Promise.reject(e)));
}

/** The first video track's getSettings() as { width, height, fps } (what the device gave), or null. */
export function cameraGot(stream) {
  const s = stream?.getVideoTracks?.()[0]?.getSettings?.();
  return s ? { width: s.width ?? null, height: s.height ?? null, fps: s.frameRate ? Math.round(s.frameRate) : null } : null;
}

const WHY = {
  insecure: 'camera.insecure', 'no-camera-api': 'camera.no-api',
  NotAllowedError: 'camera.denied', SecurityError: 'camera.denied',
  NotFoundError: 'camera.not-found', OverconstrainedError: 'camera.not-found',
  NotReadableError: 'camera.busy', AbortError: 'camera.failed',
};

/** Every key this file shows (the page's table should have them all). */
export const IMAGE_TEXT = Object.freeze([
  'camera.offer', 'camera.stop', 'camera.starting', 'marker.aim', 'marker.lost',
  ...new Set(Object.values(WHY)), 'camera.failed-why', 'camera.worker', 'camera.detail', 'origin.fixed',
]);

/** -> { ok, reason, key }. `env`: the window (isSecureContext, navigator). key: what to tell the visitor. */
export function imageSupport(env = globalThis) {
  if (!env.isSecureContext) return { ok: false, reason: 'insecure', key: WHY.insecure };
  if (typeof env.navigator?.mediaDevices?.getUserMedia !== 'function') return { ok: false, reason: 'no-camera-api', key: WHY['no-camera-api'] };
  return { ok: true, reason: '', key: '' };
}

/** What to tell the visitor when starting failed (an error of getUserMedia, of loading MindAR, …), from `text`. */
export const sayWhy = (e, text) => {
  const say = wordsOf(text);
  if (e?.name === 'WorkerError') return say('camera.worker');
  return WHY[e?.name] ? say(WHY[e.name]) : say('camera.failed-why', { why: e?.name && e.name !== 'Error' ? e.name : e?.message ?? e });
};

class ImageFinder {
  constructor({
    space,                     // () -> the references (`space`, version 2); the page gives it
    vfov,                      // this device's vertical field of view in degrees, or () -> it (optional; none: the space's camera_vfov_deg)
    capture,                   // { width, height, fps } to ask the camera for (optional; none: CAMERA_ASK)
    loadMindAR = () => import(MINDAR),   // -> { Controller }
    getStream = (constraints) => navigator.mediaDevices.getUserMedia(constraints),
    makeVideo,                 // async (stream) -> a playing <video> (videoWidth, videoHeight, remove())
    controllerOptions = {},    // MindAR's own (filterMinCF, filterBeta, warmupTolerance, missTolerance)
    onState = () => {}, onError = (e) => console.warn('ar-nodes: image tracking:', e),
    observe = () => {},        // (observation) -> nothing: the boundary "observation" (Origin.observe)
    now = () => performance.now(),
  } = {}) {
    Object.assign(this, { space, vfov, capture, loadMindAR, getStream, makeVideo, controllerOptions, onState, onError, observe, now });
    this.name = IMAGE_FINDER;
    this.state = 'idle';       // idle -> starting -> looking -> tracked <-> lost   (looking again when the picture's size changed; broken: MindAR's Worker failed)
    this.stream = null; this.video = null; this.lib = null; this.controller = null;
    this.data = ''; this.dims = null; this.input = [0, 0]; this.matrix = null; this.target = -1; this.ref = null; this.fov = null; this.vfovDeg = null; this.seen = false; this.sees = false; this.told = ''; this.stopped = false; this.building = false;
    this.asked = null; this.got = null; this.fellBack = null;   // the video constraints used, what the device gave, the refusal before (or null)
    // what the page can show while looking (the detail): frames MindAR went through, matrices it gave, a broken Worker
    this.frames = 0; this.found = 0; this.why = '';
  }

  _say(state) { if (state !== this.state) { this.state = state; this.onState(state, this); } }

  /** The vertical field of view asked for now (this device's, else the space's), or null (MindAR's own then). */
  _fov(space) { return cameraVfovDeg(space, typeof this.vfov === 'function' ? this.vfov() : this.vfov); }

  async start() {
    this.stopped = false; this._say('starting');
    // first thing, with nothing awaited before: the camera is asked for inside the visitor's tap
    const stream = openCamera(this.getStream, cameraConstraints(this.capture));
    try {
      let opened;
      [opened, this.lib] = await Promise.all([stream, this.loadMindAR()]);
      ({ stream: this.stream, asked: this.asked, fellBack: this.fellBack } = opened);
      this.got = cameraGot(this.stream);
      if (this.fellBack) this.onError(new Error(`the camera refused the size asked for (${this.fellBack}); asked again without it`));
      this.video = await this.makeVideo(this.stream);
      await this._build();
    } catch (e) {
      stream.then((o) => o.stream?.getTracks?.().forEach((t) => t.stop()), () => {});
      this.stop();
      throw e;
    }
  }

  /** A Controller for the picture's size and the tracking data now (again when the device is turned and the size changes, or the space names other data). */
  async _build() {
    this.building = true;
    try {
      this.controller?.stopProcessVideo(); this.controller = null; this.matrix = null; this.target = -1; this.sees = false;
      const v = this.video;
      // MindAR draws its input at the element's width and height (the attributes), not at videoWidth / videoHeight: a
      // <video> sized only by CSS has 0 × 0 there, every frame is drawn empty, no point is found and nothing is said.
      v.width = v.videoWidth; v.height = v.videoHeight;
      let c;
      try {
        c = new this.lib.Controller({
          inputWidth: v.videoWidth, inputHeight: v.videoHeight, maxTrack: 1, ...this.controllerOptions,
          onUpdate: (d) => {
            if (c !== this.controller) return;
            if (d.type === 'processDone') this.frames++;
            else if (d.type === 'updateMatrix') this._observe(d);   // the picture found says which reference it is (its number in the data)
          },
        });
      } catch (e) { throw e?.name === 'SecurityError' ? workerFailed(e) : e; }   // a Worker the page may not make
      // the camera's field of view, before the targets are added (they hand projectionTransform to the Worker)
      const space = typeof this.space === 'function' ? this.space() : null;
      this.fov = this._fov(space);
      this.vfovDeg = fixMindarFov(c, this.fov);
      // MindAR matches in a Worker (made from a blob: or data: URL). If the page may not run it (a Content-Security-Policy
      // without worker-src blob:/data:), the Worker only fires 'error' and MindAR waits for its answer for ever.
      c.worker?.addEventListener?.('error', (ev) => {
        if (c !== this.controller && !this.building) return;
        this.why = ev?.message || 'error'; this._say('broken'); this.onError(workerFailed(ev));
      });
      const data = imageData(space);
      if (!data) throw new Error('ar-nodes: the image finder needs a space with a reference that has image data, from the page');
      this.data = data;
      const { dimensions } = await c.addImageTargets(data);
      await c.dummyRun(v);
      if (this.stopped) return;
      this.dims = dimensions; this.input = [v.videoWidth, v.videoHeight]; this.controller = c;
      c.processVideo(v);
      // 'looking' again even when it was already said: the page fits its drawing camera to the new Controller
      if (this.state === 'looking') this.onState('looking', this); else this._say('looking');
    } finally { this.building = false; }
  }

  /** Every frame: the Controller is made again when it must be, and the state says what is seen. -> seen now */
  update() {
    const v = this.video;
    if (!this.controller || !v || this.state === 'broken') return false;
    if (v.videoWidth !== this.input[0] || v.videoHeight !== this.input[1]) {
      if (!this.building && v.videoWidth > 0) this._build().catch(this.onError);
      return false;
    }
    const space = this.space();
    const data = imageData(space);
    if (data && data !== this.data) {   // the space names other tracking data now: read it
      if (!this.building) { this.data = data; this._build().catch(this.onError); }
      return false;
    }
    if (this._fov(space) !== this.fov) {   // another field of view now: a Controller again with it
      if (!this.building) this._build().catch(this.onError);
      return false;
    }
    if (this.sees && !refByTarget(space, this.data, this.target)) this.sees = false;   // the space has no row for that picture now
    if (!this.sees) {
      if (this.seen) { if (this.told !== 'lost') this._tell({ lost: true, target: this.target }); this._say('lost'); }
      return false;
    }
    this._say('tracked');
    return true;
  }

  _tell(o) { this.told = o.lost ? 'lost' : 'seen'; this.observe({ t: this.now(), ...o }); }

  /** MindAR gave a matrix, or none, for a picture: said as an observation at once (seen: the reference in the camera's
   *  space, metres; lost: the picture followed is gone, or a picture without a row took its place). */
  _observe(d) {
    if (!d.worldMatrix && d.targetIndex !== this.target) return;   // nothing new about the picture followed
    if (d.worldMatrix) { this.matrix = d.worldMatrix; this.target = d.targetIndex; this.found++; } else this.matrix = null;
    const ref = this.matrix ? refByTarget(this.space?.(), this.data, this.target) : null;
    const seen = ref && referenceFromTarget(this.matrix, this.dims?.[this.target], ref.width_m);
    if (seen) {
      this.ref = ref; this.sees = this.seen = true;
      this._tell({ target: this.target, ref: ref.id ?? null, row: ref, point: seen.point, right: seen.right, up: seen.up });
    } else { const was = this.told; this.sees = false; if (was === 'seen' || !d.worldMatrix) this._tell({ lost: true, target: d.targetIndex }); }
  }

  stop() {
    this.stopped = true;
    try { this.controller?.stopProcessVideo(); } catch (e) { this.onError(e); }
    this.controller = null; this.matrix = null;
    this.stream?.getTracks?.().forEach((t) => t.stop()); this.stream = null;
    this.video?.remove?.(); this.video = null;
    this._say('idle');
  }
}

export function imageFinder(options) { return new ImageFinder(options); }

function workerFailed(e) {
  const err = new Error(`MindAR's Worker cannot run: ${e?.message ?? e}`);
  err.name = 'WorkerError';
  return err;
}

function domVideo(stream, view) {
  return new Promise((resolve, reject) => {
    const v = view.ownerDocument.createElement('video');
    for (const a of ['autoplay', 'muted', 'playsinline']) v.setAttribute(a, '');
    v.muted = true;
    v.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;object-fit:cover;z-index:0';
    v.addEventListener('loadedmetadata', () => { v.play().catch(() => {}); resolve(v); }, { once: true });
    v.addEventListener('error', () => reject(new Error('the camera picture did not start')), { once: true });
    view.prepend(v);
    v.srcObject = stream;
  });
}

/**
 * The page's side. renderer (made with alpha: true), camera, root, origin, registerFinder: the page's own;
 * view: the element the canvas is in; mount: where the button and the note go;
 * space: () -> the references (the page's `space`; it names the tracking data — the plugin has no picture of its own);
 * keeper: the keeper's factory the page chose (optional; none: 'observed' of origin.js);
 * vfov: this device's vertical field of view in degrees, or () -> it (optional; none: the space's camera_vfov_deg);
 * capture: { width, height, fps } to ask the camera for (optional; none: CAMERA_ASK);
 * onCamera(on): the page shows / hides what would cover the camera's picture and sets its own camera back when off;
 * text: the page's words (key -> sentence, IMAGE_TEXT); without it the keys are shown; auto: ask for the camera at once. -> { on, state, why, start(), stop() }
 */
export function offerCamera({ renderer, camera, root, origin, registerFinder, view, mount, space, vfov, capture, keeper,
  text, onCamera = () => {}, auto = false, env = globalThis }) {
  registerFinder(IMAGE_FINDER, imageFinder);
  const doc = view.ownerDocument, canvas = renderer.domElement;
  const note = doc.createElement('span'); note.id = 'cam-note';
  const api = { on: false, state: 'idle', why: '', finder: null, start, stop, detail };
  const say = wordsOf(text), fixed = (why) => say('origin.fixed', { why });
  const support = imageSupport(env);
  if (!support.ok) { api.why = support.reason; note.textContent = fixed(say(support.key)); mount.append(note); return api; }
  const button = doc.createElement('button'); button.id = 'cam'; button.type = 'button'; button.textContent = say('camera.offer');
  button.style.cssText = 'pointer-events:auto;font:inherit;color:inherit;background:#26304f;border:1px solid #4a5a96;border-radius:6px;padding:4px 10px';
  mount.append(button, note);

  // the drawing camera sits where the device's camera is: at the origin of the space the finder gives the root's pose in
  const fit = () => {
    const k = api.finder, v = k?.video;
    if (!api.on || !k?.controller || !v?.videoWidth) return;
    camera.position.set(0, 0, 0); camera.quaternion.set(0, 0, 0, 1);
    camera.fov = cameraFovDeg(k.controller.getProjectionMatrix()[5], [v.videoWidth, v.videoHeight], [view.clientWidth, view.clientHeight]);
    camera.aspect = view.clientWidth / view.clientHeight;
    camera.updateProjectionMatrix();
  };
  // what is shown: the finder's state says what it is doing, the keeper's quality says what the World is worth
  const paint = () => {
    if (!api.on) return;
    const s = api.state, q = origin.quality.state;
    const key = s === 'starting' ? 'camera.starting' : s === 'broken' ? 'camera.worker' : s === 'looking' ? 'marker.aim' : q === 'held' ? 'marker.lost' : q === 'tracked' ? '' : null;
    if (key !== null) note.textContent = key && say(key);
    if (q !== 'none') root.visible = true;   // lost: shown as the keeper keeps it, neither hidden nor faded
  };
  origin.onQuality(paint);
  const onState = (state, finder) => {
    api.state = state;
    if (!api.on) return;
    if (state === 'looking') { api.finder = finder; fit(); }
    paint();
  };
  async function back() {
    api.on = false; api.finder = null;
    await origin.use('fixed');
    root.visible = true; note.textContent = ''; button.textContent = say('camera.offer');
    onCamera(false);
  }
  async function start() {
    if (api.on) return;
    api.on = true; api.why = ''; button.disabled = true;
    try {
      api.finder = await origin.use(IMAGE_FINDER, { space, vfov, capture, onState, makeVideo: (s) => domVideo(s, view), ...(keeper ? { keeper } : {}) });
      canvas.style.position = 'relative'; canvas.style.zIndex = '1';
      root.visible = origin.quality.state !== 'none';   // nothing at the fixed place: wait until a reference is seen once
      onCamera(true); fit();
      button.textContent = say('camera.stop');
    } catch (e) {
      console.warn('ar-nodes: the camera did not start:', e);
      await back();
      api.why = e?.name && e.name !== 'Error' ? e.name : String(e?.message ?? e);
      note.textContent = fixed(sayWhy(e, text));
    }
    button.disabled = false;
  }
  async function stop() { if (api.on) await back(); }
  // One line for the page's detail (two taps): the state, MindAR's input, frames gone through per second, matrices given,
  // and what the camera gave (getSettings: width × height @ fps; '!' after it: the size asked for was refused).
  let last = { t: 0, frames: 0, rate: 0 };
  function detail(now = performance.now() / 1000) {
    const k = api.finder;
    if (!api.on || !k) return '';
    if (now - last.t >= 1) { last = { t: now, frames: k.frames, rate: last.t ? (k.frames - last.frames) / (now - last.t) : 0 }; }
    const v = k.video;
    return say('camera.detail', { state: api.state, input: k.input.join('×'), video: v ? `${v.videoWidth}×${v.videoHeight}` : '-',
      frames: k.frames, rate: last.rate.toFixed(0), found: k.found, why: k.why || '-', vfov: k.vfovDeg ?? '-',
      got: k.got ? `${k.got.width ?? '?'}×${k.got.height ?? '?'}@${k.got.fps ?? '?'}${k.fellBack ? '!' : ''}` : '-' });
  }
  button.addEventListener('click', () => (api.on ? stop() : start()));
  env.addEventListener?.('resize', fit);
  if (auto) start();
  return api;
}
