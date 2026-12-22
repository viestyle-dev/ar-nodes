// origin-image-math.js — a reference (a printed or shown picture) as MindAR's image tracking reports it.
// No DOM, no camera, no three.js, no MindAR: numbers in, numbers out.
//
// MindAR 1.2.5 (image-target/controller.js, _glModelViewMatrix) reports for a target a column-major 4x4 `worldMatrix`
// in the camera's space (OpenGL style: +X right, +Y up, the camera looks along -Z), in units of the target image's
// pixels:  column 0 = the image's right,  column 1 = the image's up,  column 2 = out of the paper (towards the viewer),
//          column 3 = where the image's bottom-left corner is.
// The reference's point (the agreement, "Coordinates") is the middle of its bottom edge: column 3 + column 0 * w/2, and one
// pixel is width / w metres. Where the World is from there — which way is up, the reference's place in the World,
// the World's scale — is the rule of origin-space.js (worldFromReference), not decided here.

const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a) => { const n = Math.hypot(a[0], a[1], a[2]); return n > 1e-12 ? [a[0] / n, a[1] / n, a[2] / n] : null; };

/**
 * The reference in the camera's space, in metres.
 *   worldMatrix: 16 numbers as MindAR gives them (null while the target is not seen)
 *   dimensions:  [w, h] of the target image in pixels (from the tracking data)
 *   width:       the real length of the image's width, in metres (the reference's `width_m`)
 * The matrix comes through a per-element filter, so its axes are made square to each other again here.
 * -> { point [x,y,z] (the middle of the bottom edge), right, up, out (unit: the image's right, its up, out of its
 *      face) } or null
 */
export function referenceFromTarget(worldMatrix, dimensions, width) {
  const m = worldMatrix, [w, h] = dimensions ?? [];
  if (!m || m.length < 16 || !(w > 0) || !(h > 0) || !(width > 0)) return null;
  const right = unit([m[0], m[1], m[2]]);
  if (!right) return null;
  const d = dot([m[4], m[5], m[6]], right);
  const up = unit([m[4] - d * right[0], m[5] - d * right[1], m[6] - d * right[2]]);
  if (!up) return null;
  const k = width / w;
  const point = [0, 1, 2].map((i) => (m[12 + i] + m[i] * w / 2) * k);
  if (!point.every(Number.isFinite)) return null;
  return { point, right, up, out: cross(right, up) };
}

/**
 * The other way round: the matrix MindAR would report for a reference whose bottom edge's middle is at `point`, with
 * the unit directions `right` and `up` (square to each other) of its image (for tests and checks).
 */
export function targetFromReference({ point, right, up }, dimensions, width) {
  const [w] = dimensions, k = width / w, out = cross(right, up);
  const t = [0, 1, 2].map((i) => point[i] / k - right[i] * w / 2);
  return [...right, 0, ...up, 0, ...out, 0, ...t, 1];
}

/** The focal length in pixels for a picture `height` px tall seen with the vertical field of view `fovDeg`. */
export function focalPx(height, fovDeg) {
  return height / 2 / Math.tan(fovDeg * Math.PI / 360);
}

/** The vertical field of view (degrees) a column-major 4x4 GL projection matrix draws with. */
export function fovFromProjection(m) {
  return 2 * Math.atan(1 / m[5]) * 180 / Math.PI;
}

/** MindAR 1.2.5's own assumption for the camera's vertical field of view (controller-mGt1s8dJ.js:55189): its, not ours. */
export const MINDAR_VFOV_DEG = 45;

/**
 * Give MindAR's Controller the camera's vertical field of view, in place. MindAR's constructor sets
 *   projectionTransform = [[f,0,w/2],[0,f,h/2],[0,0,1]], f = (h/2) / tan(45deg/2), and projectionMatrix from it;
 * projectionTransform is handed to the Worker and the tracker in addImageTargets(), so this is called between
 * `new Controller()` and `addImageTargets()`. projectionMatrix (what getProjectionMatrix() gives the drawing side,
 * cameraFovDeg) is made again from the same numbers, so the matching and the drawing use one value.
 *   fovDeg: degrees (0 < fovDeg < 180); anything else changes nothing (MindAR's own 45 stays)
 * -> the vertical field of view the Controller now works with (fovDeg, or MINDAR_VFOV_DEG when nothing was changed)
 * Any object of the Controller's shape (inputWidth, inputHeight, projectionTransform, _glProjectionMatrix) will do;
 * one without projectionTransform is left as it is. The value comes from outside; this file has no device's number.
 */
export function fixMindarFov(controller, fovDeg) {
  const t = controller?.projectionTransform;
  if (typeof fovDeg !== 'number' || !(fovDeg > 0 && fovDeg < 180) || !Array.isArray(t)) return MINDAR_VFOV_DEG;
  const f = focalPx(controller.inputHeight, fovDeg);
  t[0][0] = f; t[1][1] = f;   // in place: the same array goes to the Worker later
  if (typeof controller._glProjectionMatrix === 'function') {
    controller.projectionMatrix = controller._glProjectionMatrix({ projectionTransform: t, width: controller.inputWidth, height: controller.inputHeight, near: 10, far: 100000 });
  }
  return fovDeg;
}

/**
 * The vertical field of view (degrees) of the drawing camera, so that what is drawn lies on the camera's picture.
 * The picture ([vw, vh]) covers the view ([cw, ch]) from its centre (CSS object-fit: cover); proj5 is element 5 of
 * MindAR's projection matrix (1 / tan(half of the picture's vertical field of view): fixMindarFov's value, or 45).
 */
export function cameraFovDeg(proj5, [vw, vh], [cw, ch]) {
  const shown = vh * Math.max(cw / vw, ch / vh); // the picture's height on the page; the view shows `ch` of it
  return 2 * Math.atan((ch / shown) / proj5) * 180 / Math.PI;
}
