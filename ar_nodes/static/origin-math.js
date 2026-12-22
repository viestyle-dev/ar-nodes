// origin-math.js — the World's pose from two points taken by hand. No DOM, no WebXR, no three.js.
//
// The two points are the ends of a reference's bottom edge: A, the bottom-left corner, then B, the bottom-right
// (the picture read the right way up). They come in a space whose +Y is up against gravity (WebXR 'local-floor'),
// right-handed, in metres. The middle of AB is the reference's point, A->B is its right, +Y is up: the rule of
// origin-space.js (the agreement, "Coordinates") then puts the World. Which reference was taken is decided by the
// length |AB|: the row of the `space` whose `width_m` is nearest.
// Nothing here depends on how the reference is placed (flat, upright, overhead): the bottom edge is level in all.

import { refByWidth, worldFromReference, quaternionFromAxes } from './origin-space.js';

// quaternions (x, y, z, w): the product a*b (b first, then a), the inverse of a unit one, a vector turned by one
const qmul = (a, b) => [
  a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
  a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
  a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
  a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
];
const qinv = (q) => [-q[0], -q[1], -q[2], q[3]];
const qrot = (q, v) => qmul(qmul(q, [v[0], v[1], v[2], 0]), qinv(q)).slice(0, 3);

/**
 * What two points say about a reference: -> { point (the middle of AB), right (A->B), up [0,1,0],
 * edge (|AB|, m), rise (B.y - A.y, m) }, or null when they give no level direction (closer than `minEdge` seen
 * from above). A height difference between A and B is not turned into a tilt: it is reported (rise).
 */
export function referenceFromTwoPoints(a, b, { minEdge = 0.02 } = {}) {
  const right = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  if (!(Math.hypot(right[0], right[2]) >= minEdge)) return null;
  return { point: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2], right, up: [0, 1, 0], edge: Math.hypot(...right), rise: right[1] };
}

/**
 * The World from A and B, taken in this order, and the `space` (the references' rows).
 * -> { position, quaternion, scale, x, y, z, level (see worldFromReference), ref (the row chosen),
 *      point (the middle of AB), edge (measured |AB|, m), edgeError (edge - ref.width_m, m), rise (m) }
 *    or null: no direction from the points, or no usable row in the space.
 */
export function originFromTwoPoints(a, b, space, options) {
  const found = referenceFromTwoPoints(a, b, options);
  const ref = found && refByWidth(space, found.edge);
  const world = ref && worldFromReference(found, ref);
  if (!world) return null;
  return { ...world, ref, point: found.point, edge: found.edge, edgeError: found.edge - ref.width_m, rise: found.rise };
}

/**
 * Where the anchor goes, and the World seen from it. The anchor is the reference itself: at its point (the middle of
 * AB), turned as its level frame (its level right, up, x cross y). That pose comes from the two points alone, so it
 * stays when the `space` changes; only `offset` (the World in the anchor's frame: in_world and world_scale) changes.
 * -> { anchor: { position, quaternion }, offset: { position (m), quaternion } }
 */
export function anchorPose(origin) {
  const { level: l, point } = origin;
  const q = quaternionFromAxes(l.x, l.y, l.z), back = qinv(q);
  const d = [origin.position[0] - point[0], origin.position[1] - point[1], origin.position[2] - point[2]];
  return { anchor: { position: [...point], quaternion: q }, offset: { position: qrot(back, d), quaternion: qmul(back, origin.quaternion) } };
}

/** The root's pose from where the anchor is now and the offset: -> { position, quaternion }. */
export function fromAnchor(position, quaternion, offset) {
  const p = qrot(quaternion, offset.position);
  return { position: [position[0] + p[0], position[1] + p[1], position[2] + p[2]], quaternion: qmul(quaternion, offset.quaternion) };
}

/**
 * Were A and B likely taken the other way round? Two points alone cannot tell: swapped, they give the World turned
 * half a turn about the middle of AB. The one who takes them stands on the reading side as a rule, that is at +Z of
 * the reference's level frame (in front of its bottom edge; for an upright one, in front of its face); at -Z the
 * order is suspect. `viewer`: the head's position in the outside space. Only a hint (for a warning), never used to
 * change the World.
 */
export function likelySwapped(origin, viewer) {
  const z = origin.level.z, p = origin.point;
  return (viewer[0] - p[0]) * z[0] + (viewer[1] - p[1]) * z[1] + (viewer[2] - p[2]) * z[2] < 0;
}
