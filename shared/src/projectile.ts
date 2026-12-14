/** Снаряди: проста точкова фізика з гравітацією, відскоками та вибухами. Спільна для клієнта й сервера. */
import { WEAPONS, type WeaponKind } from './characters';
import type { AABB, Vec3, WorldBox } from './types';

export interface Projectile {
  id: number;
  kind: WeaponKind;
  ownerId: string;
  pos: Vec3;
  vel: Vec3;
  age: number;
  /** Кут обертання (для візуалу). */
  spin: number;
  alive: boolean;
  /** Множник урону (удар з ноги тощо); нема — 1. */
  power?: number;
  /** Множник розміру (заряджене яйце більше — і влучити ним легше). */
  size?: number;
  /** Свій вибух замість вибуху зброї (заряджений удар ногою). */
  blast?: { radius: number; damage: number };
}

export interface ProjectileEvent {
  type: 'bounce' | 'impact';
  pos: Vec3;
  normal: Vec3;
  /** Індекс цілі, у яку влучили напряму, або -1. */
  target: number;
}

const inside = (p: Vec3, b: AABB, r: number) =>
  p.x > b.min.x - r && p.x < b.max.x + r && p.y > b.min.y - r && p.y < b.max.y + r && p.z > b.min.z - r && p.z < b.max.z + r;

/** Нормаль грані боксу, через яку зайшла точка (за найменшим проникненням). */
function faceNormal(p: Vec3, b: AABB, r: number): Vec3 {
  const pens = [
    { n: { x: -1, y: 0, z: 0 }, d: p.x - (b.min.x - r) },
    { n: { x: 1, y: 0, z: 0 }, d: b.max.x + r - p.x },
    { n: { x: 0, y: -1, z: 0 }, d: p.y - (b.min.y - r) },
    { n: { x: 0, y: 1, z: 0 }, d: b.max.y + r - p.y },
    { n: { x: 0, y: 0, z: -1 }, d: p.z - (b.min.z - r) },
    { n: { x: 0, y: 0, z: 1 }, d: b.max.z + r - p.z },
  ];
  pens.sort((a, c) => a.d - c.d);
  return pens[0]!.n;
}

/**
 * Крок снаряда. Рух ділиться на підкроки, щоб швидкі ракети не проскакували крізь тонкі стіни.
 * Повертає подію або null.
 */
export function stepProjectile(p: Projectile, dt: number, boxes: readonly WorldBox[], targets: readonly AABB[]): ProjectileEvent | null {
  const w = WEAPONS[p.kind];
  p.age += dt;
  p.spin += w.spin * dt;
  if (w.fuse > 0 && p.age >= w.fuse) {
    p.alive = false;
    return { type: 'impact', pos: { ...p.pos }, normal: { x: 0, y: 1, z: 0 }, target: -1 };
  }
  if (p.age > 8) {
    p.alive = false;
    return null;
  }
  const speed = Math.hypot(p.vel.x, p.vel.y, p.vel.z);
  const steps = Math.max(1, Math.ceil((speed * dt) / 0.15));
  const h = dt / steps;
  for (let s = 0; s < steps; s++) {
    p.vel.y -= w.gravity * h;
    p.pos.x += p.vel.x * h;
    p.pos.y += p.vel.y * h;
    p.pos.z += p.vel.z * h;

    for (let i = 0; i < targets.length; i++) {
      if (inside(p.pos, targets[i]!, w.radius * (p.size ?? 1))) {
        p.alive = false;
        return { type: 'impact', pos: { ...p.pos }, normal: { x: -p.vel.x / speed, y: -p.vel.y / speed, z: -p.vel.z / speed }, target: i };
      }
    }
    for (const b of boxes) {
      if (!inside(p.pos, b, w.radius)) continue;
      const n = faceNormal(p.pos, b, w.radius);
      if (w.bounce) {
        // Виштовхуємо назовні й відбиваємо швидкість із втратою енергії.
        if (n.x) p.pos.x = n.x > 0 ? b.max.x + w.radius : b.min.x - w.radius;
        if (n.y) p.pos.y = n.y > 0 ? b.max.y + w.radius : b.min.y - w.radius;
        if (n.z) p.pos.z = n.z > 0 ? b.max.z + w.radius : b.min.z - w.radius;
        const vn = p.vel.x * n.x + p.vel.y * n.y + p.vel.z * n.z;
        const e = 0.45;
        p.vel.x -= (1 + e) * vn * n.x;
        p.vel.y -= (1 + e) * vn * n.y;
        p.vel.z -= (1 + e) * vn * n.z;
        // Тертя об поверхню.
        p.vel.x *= 0.8;
        p.vel.z *= 0.8;
        if (Math.abs(vn) > 1.5) return { type: 'bounce', pos: { ...p.pos }, normal: n, target: -1 };
        return null;
      }
      p.alive = false;
      return { type: 'impact', pos: { ...p.pos }, normal: n, target: -1 };
    }
  }
  return null;
}

/**
 * Кут пострілу, щоб снаряд із гравітацією влучив у точку (низька траєкторія).
 * Повертає напрям або null, якщо швидкості не вистачає.
 */
export function ballisticDir(from: Vec3, to: Vec3, speed: number, gravity: number): Vec3 | null {
  const dx = to.x - from.x;
  const dz = to.z - from.z;
  const dy = to.y - from.y;
  const d = Math.hypot(dx, dz);
  if (gravity < 0.01 || d < 0.01) {
    const l = Math.hypot(dx, dy, dz) || 1;
    return { x: dx / l, y: dy / l, z: dz / l };
  }
  const v2 = speed * speed;
  const disc = v2 * v2 - gravity * (gravity * d * d + 2 * dy * v2);
  if (disc < 0) return null;
  const angle = Math.atan((v2 - Math.sqrt(disc)) / (gravity * d));
  const c = Math.cos(angle);
  return { x: (dx / d) * c, y: Math.sin(angle), z: (dz / d) * c };
}
