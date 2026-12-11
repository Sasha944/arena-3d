import type { AABB, Vec3 } from './types';

export const v3 = (x = 0, y = 0, z = 0): Vec3 => ({ x, y, z });
export const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

/** Напрям «вперед» для yaw (Three.js: yaw = 0 дивиться в -Z). */
export function forwardFromYaw(yaw: number): Vec3 {
  return { x: -Math.sin(yaw), y: 0, z: -Math.cos(yaw) };
}
export function rightFromYaw(yaw: number): Vec3 {
  return { x: Math.cos(yaw), y: 0, z: -Math.sin(yaw) };
}
export function dirFromYawPitch(yaw: number, pitch: number): Vec3 {
  const c = Math.cos(pitch);
  return { x: -Math.sin(yaw) * c, y: Math.sin(pitch), z: -Math.cos(yaw) * c };
}

/** Найкоротша різниця кутів (-PI..PI). */
export function angleDelta(from: number, to: number): number {
  let d = (to - from) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return d;
}

/**
 * Перетин променя з AABB (slab-метод). Повертає відстань t або -1.
 * dir має бути нормалізованим.
 */
export function rayAABB(o: Vec3, d: Vec3, b: AABB, maxT: number, outNormal?: Vec3): number {
  let tmin = 0;
  let tmax = maxT;
  let axis = -1;
  let sign = 0;
  const axes = ['x', 'y', 'z'] as const;
  for (let i = 0; i < 3; i++) {
    const a = axes[i]!;
    const od = o[a];
    const dd = d[a];
    const lo = b.min[a];
    const hi = b.max[a];
    if (Math.abs(dd) < 1e-9) {
      if (od < lo || od > hi) return -1;
      continue;
    }
    const inv = 1 / dd;
    let t1 = (lo - od) * inv;
    let t2 = (hi - od) * inv;
    let s = -1;
    if (t1 > t2) {
      const tmp = t1;
      t1 = t2;
      t2 = tmp;
      s = 1;
    }
    if (t1 > tmin) {
      tmin = t1;
      axis = i;
      sign = s;
    }
    if (t2 < tmax) tmax = t2;
    if (tmin > tmax) return -1;
  }
  if (outNormal) {
    outNormal.x = outNormal.y = outNormal.z = 0;
    if (axis >= 0) outNormal[axes[axis]!] = sign;
  }
  return tmin;
}
