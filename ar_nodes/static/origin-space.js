// origin-space.js — the references the World is put from (`space`, version 2), and the one rule every origin
// keeper puts the World by. No DOM, no camera, no WebXR, no three.js: numbers in, numbers out.
//
// The agreement (README.md, "Coordinates"):
//   A reference is a rectangle in the real world. Its point is the middle of its bottom edge; its right is the
//   direction of the bottom edge from left to right (the picture read the right way up).
//   World axes: Y is up against gravity, X is the reference's right made level, Z = X x Y (right-handed). They do
//   not depend on how the reference is placed.
//   The World's origin: the reference's point is at `in_world.position` (World units) and the reference's level
//   right is World +X turned about +Y by `in_world.yaw_deg` (anticlockwise seen from above).
//   One World unit is `world_scale` metres of the real world.
//
// A keeper finds a reference in its own space (metres): where its point is, where its right points, and which way
// is up. worldFromReference() gives the World's pose there, for the root: position, quaternion, scale.
// Which way is up: from gravity where the device knows it; where it does not, from the reference's `placement`
// (the tilt the reference should have: expectedUp()).

const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a) => { const n = a ? Math.hypot(a[0], a[1], a[2]) : 0; return n > 1e-12 ? [a[0] / n, a[1] / n, a[2] / n] : null; };
const num = (v) => typeof v === 'number' && Number.isFinite(v);
const vec3 = (v) => Array.isArray(v) && v.length === 3 && v.every(num);

export const PLACEMENTS = Object.freeze(['floor', 'wall', 'ceiling']);

/** Is this row one a keeper can use? (the keys the rule needs; `image` and `id` are not needed by every keeper) */
function usable(ref) {
  return !!ref && num(ref.width_m) && ref.width_m > 0 && num(ref.world_scale) && ref.world_scale > 0 &&
    PLACEMENTS.includes(ref.placement) && vec3(ref.in_world?.position) && num(ref.in_world?.yaw_deg);
}

/** The usable rows of a `space` (version 2), in its order. Anything else — no space, another version — gives []. */
export function spaceRefs(space) {
  return space?.version === 2 && Array.isArray(space.refs) ? space.refs.filter(usable) : [];
}

/** The reference's height in metres: `height_m`, else width x aspect, else the width (a square). */
export function refHeight(ref) {
  if (num(ref.height_m) && ref.height_m > 0) return ref.height_m;
  return num(ref.aspect) && ref.aspect > 0 ? ref.width_m * ref.aspect : ref.width_m;
}

/** Where the data for image tracking is: the `image.data` of the first row that has one ('' when none has). */
export function imageData(space) {
  return spaceRefs(space).find((r) => typeof r.image?.data === 'string' && r.image.data)?.image.data ?? '';
}

/** The row of the picture number `target` in the data `data` (what image tracking found), or null. */
export function refByTarget(space, data, target) {
  return spaceRefs(space).find((r) => r.image?.data === data && r.image?.target === target) ?? null;
}

/** The row whose `width_m` is nearest to a measured length (metres), or null. Equally near: the earlier row. */
export function refByWidth(space, length) {
  let best = null;
  if (!num(length)) return null;
  for (const r of spaceRefs(space)) if (!best || Math.abs(r.width_m - length) < Math.abs(best.width_m - length)) best = r;
  return best;
}

/**
 * The camera's vertical field of view in degrees: the device's own value when it has one (the page's), else the
 * space's `camera_vfov_deg`, else null (the image keeper then leaves MindAR's own 45). A value outside 0..180 is none.
 */
export function cameraVfovDeg(space, own) {
  const ok = (v) => num(v) && v > 0 && v < 180;
  if (ok(own)) return own;
  const v = space?.version === 2 ? space.camera_vfov_deg : null;
  return ok(v) ? v : null;
}

/**
 * Up, for a device that does not know gravity: the tilt the reference should have by its `placement`.
 *   right, up: the reference's own right and up (unit, in the keeper's space); its face looks along right x up.
 *   floor: it lies face up (up = its face);  wall: it stands (up = its own up);  ceiling: it lies face down.
 */
export function expectedUp(placement, right, up) {
  const out = cross(right, up);
  if (placement === 'wall') return unit(up);
  if (placement === 'ceiling') return unit(out.map((c) => -c));
  return placement === 'floor' ? unit(out) : null;
}

/** The quaternion (x, y, z, w) of the rotation whose columns are the unit axes x, y, z. */
export function quaternionFromAxes(x, y, z) {
  const tr = x[0] + y[1] + z[2];
  if (tr > 0) { const s = 0.5 / Math.sqrt(tr + 1); return [(y[2] - z[1]) * s, (z[0] - x[2]) * s, (x[1] - y[0]) * s, 0.25 / s]; }
  if (x[0] > y[1] && x[0] > z[2]) { const s = 2 * Math.sqrt(1 + x[0] - y[1] - z[2]); return [0.25 * s, (y[0] + x[1]) / s, (z[0] + x[2]) / s, (y[2] - z[1]) / s]; }
  if (y[1] > z[2]) { const s = 2 * Math.sqrt(1 + y[1] - x[0] - z[2]); return [(y[0] + x[1]) / s, 0.25 * s, (z[1] + y[2]) / s, (z[0] - x[2]) / s]; }
  const s = 2 * Math.sqrt(1 + z[2] - x[0] - y[1]); return [(z[0] + x[2]) / s, (z[1] + y[2]) / s, 0.25 * s, (x[1] - y[0]) / s];
}

/**
 * The World's pose in the keeper's space, from a reference found there.
 *   found: { point [x,y,z] (the middle of the reference's bottom edge, metres), right [x,y,z] (along the bottom
 *            edge, left to right), up [x,y,z] (against gravity) }
 *   ref:   the reference's row (in_world, world_scale)
 * -> { position, quaternion, scale (for the root), x, y, z (the World's unit axes),
 *      level: { x, y, z } (the reference's level frame: its right made level, up, x cross y) }
 *    or null when the right has no level part (it points along up) or the numbers are not usable.
 */
export function worldFromReference(found, ref) {
  const y = unit(found?.up), r = found?.right, p = found?.point;
  if (!y || !vec3(r) || !vec3(p) || !usable(ref)) return null;
  const d = dot(r, y);
  const lx = unit([r[0] - d * y[0], r[1] - d * y[1], r[2] - d * y[2]]);
  if (!lx) return null;
  const lz = cross(lx, y);
  // the reference's level right is World +X turned by yaw about +Y, which takes (1,0,0) to (cos, 0, -sin):
  //   lx = x cos - z sin,  lz = x sin + z cos   =>   x = lx cos + lz sin,  z = lz cos - lx sin
  const a = ref.in_world.yaw_deg * Math.PI / 180, c = Math.cos(a), s = Math.sin(a);
  const x = [0, 1, 2].map((i) => lx[i] * c + lz[i] * s), z = [0, 1, 2].map((i) => lz[i] * c - lx[i] * s);
  const k = ref.world_scale, w = ref.in_world.position;
  const position = [0, 1, 2].map((i) => p[i] - k * (x[i] * w[0] + y[i] * w[1] + z[i] * w[2]));
  const quaternion = quaternionFromAxes(x, y, z);
  if (![...position, ...quaternion].every(Number.isFinite)) return null;
  return { position, quaternion, scale: k, x, y, z, level: { x: lx, y, z: lz } };
}

/** A point of the keeper's space, in the World `world` (as worldFromReference gives it). */
export function toWorld(world, p) {
  const d = [p[0] - world.position[0], p[1] - world.position[1], p[2] - world.position[2]];
  return [dot(world.x, d) / world.scale, dot(world.y, d) / world.scale, dot(world.z, d) / world.scale];
}

/** A point of the World, in the keeper's space. */
export function fromWorld(world, p) {
  const { position: o, x, y, z, scale: k } = world;
  return [0, 1, 2].map((i) => o[i] + k * (x[i] * p[0] + y[i] * p[1] + z[i] * p[2]));
}

/**
 * The reference's four corners in the World (World units), where it should be by its row: for drawing its outline
 * and for made-up finds. bl, br: the ends of the bottom edge; tl, tr: the top edge. `placement` says which way the
 * top lies from the bottom edge: floor — level, behind it (-Z of its level frame); wall — above it; ceiling — level,
 * in front of it (+Z).
 */
export function refCorners(ref) {
  if (!usable(ref)) return null;
  const a = ref.in_world.yaw_deg * Math.PI / 180, k = ref.world_scale;
  const lx = [Math.cos(a), 0, -Math.sin(a)], lz = cross(lx, [0, 1, 0]);
  const top = ref.placement === 'wall' ? [0, 1, 0] : ref.placement === 'floor' ? lz.map((c) => -c) : lz;
  const w = ref.width_m / 2 / k, h = refHeight(ref) / k, o = ref.in_world.position;
  const at = (u, v) => [0, 1, 2].map((i) => o[i] + lx[i] * u + top[i] * v);
  return { bl: at(-w, 0), br: at(w, 0), tr: at(w, h), tl: at(-w, h) };
}
