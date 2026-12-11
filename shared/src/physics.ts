/**
 * Власна легка фізика персонажа: вертикальний циліндр проти AABB-боксів.
 *
 * Чому не Rapier: вся арена складається з осьових боксів, а персонаж — один
 * циліндр. Такий солвер — ~150 рядків, детермінований, без WASM і асинхронної
 * ініціалізації, і його можна один-в-один запускати на сервері Colyseus для
 * авторитетної симуляції та на клієнті для prediction/reconciliation.
 */
import { PLAYER } from './constants';
import { clamp, forwardFromYaw, rayAABB, rightFromYaw } from './math';
import type { AABB, MoveState, PlayerInput, Vec3, WorldBox } from './types';

const EPS = 1e-4;

export function playerAABB(pos: Vec3, out?: AABB): AABB {
  const r = PLAYER.radius;
  const o = out ?? { min: { x: 0, y: 0, z: 0 }, max: { x: 0, y: 0, z: 0 } };
  o.min.x = pos.x - r;
  o.min.y = pos.y;
  o.min.z = pos.z - r;
  o.max.x = pos.x + r;
  o.max.y = pos.y + PLAYER.height;
  o.max.z = pos.z + r;
  return o;
}

/** Найближча точка прямокутника (у площині XZ) до точки. */
function closestXZ(b: AABB, x: number, z: number) {
  return { cx: clamp(x, b.min.x, b.max.x), cz: clamp(z, b.min.z, b.max.z) };
}

function circleOverlapsXZ(b: AABB, x: number, z: number, r: number): boolean {
  const { cx, cz } = closestXZ(b, x, z);
  const dx = x - cx;
  const dz = z - cz;
  return dx * dx + dz * dz < r * r;
}

/**
 * Виштовхує коло з боксів у площині XZ і гасить швидкість уздовж нормалі —
 * завдяки цьому персонаж ковзає вздовж стін, а не «прилипає».
 */
function resolveHorizontal(s: MoveState, boxes: readonly WorldBox[]) {
  const r = PLAYER.radius;
  const feet = s.pos.y;
  const head = s.pos.y + PLAYER.height;
  for (let iter = 0; iter < 3; iter++) {
    let any = false;
    for (const b of boxes) {
      // Бокс має перетинати тіло по висоті; низькі виступи (сходинки) ігноруємо тут.
      if (b.max.y <= feet + EPS || b.min.y >= head - EPS) continue;
      const { cx, cz } = closestXZ(b, s.pos.x, s.pos.z);
      let dx = s.pos.x - cx;
      let dz = s.pos.z - cz;
      const d2 = dx * dx + dz * dz;
      if (d2 >= r * r) continue;
      let d = Math.sqrt(d2);
      if (d < EPS) {
        // Центр усередині боксу — виштовхуємо найкоротшим шляхом.
        const pen = [
          { n: [-1, 0], p: s.pos.x - b.min.x },
          { n: [1, 0], p: b.max.x - s.pos.x },
          { n: [0, -1], p: s.pos.z - b.min.z },
          { n: [0, 1], p: b.max.z - s.pos.z },
        ].sort((a, c) => a.p - c.p)[0]!;
        dx = pen.n[0]!;
        dz = pen.n[1]!;
        d = 1;
        s.pos.x += dx * (pen.p + r);
        s.pos.z += dz * (pen.p + r);
      } else {
        const push = r - d;
        dx /= d;
        dz /= d;
        s.pos.x += dx * push;
        s.pos.z += dz * push;
      }
      const vn = s.vel.x * dx + s.vel.z * dz;
      if (vn < 0) {
        s.vel.x -= vn * dx;
        s.vel.z -= vn * dz;
      }
      any = true;
    }
    if (!any) break;
  }
}

/** Пробує «переступити» низький бокс (сходинку) під час руху по землі. */
function tryStepUp(s: MoveState, boxes: readonly WorldBox[]) {
  if (!s.grounded) return;
  const r = PLAYER.radius - 0.02;
  let top = s.pos.y;
  for (const b of boxes) {
    if (b.max.y <= s.pos.y + EPS || b.max.y > s.pos.y + PLAYER.stepHeight) continue;
    if (b.min.y > s.pos.y + EPS) continue;
    if (!circleOverlapsXZ(b, s.pos.x, s.pos.z, r)) continue;
    top = Math.max(top, b.max.y);
  }
  if (top > s.pos.y) {
    // Перевіряємо, що над сходинкою вистачає місця для голови.
    for (const b of boxes) {
      if (b.min.y < top + PLAYER.height && b.max.y > top + EPS && circleOverlapsXZ(b, s.pos.x, s.pos.z, r)) return;
    }
    s.pos.y = top;
  }
}

function resolveVertical(s: MoveState, boxes: readonly WorldBox[], prevY: number) {
  const r = PLAYER.radius - 0.02;
  s.grounded = false;
  for (const b of boxes) {
    if (!circleOverlapsXZ(b, s.pos.x, s.pos.z, r)) continue;
    if (s.vel.y <= 0) {
      // Падаємо: якщо ноги перетнули верх боксу — приземляємося.
      if (prevY + EPS >= b.max.y && s.pos.y <= b.max.y) {
        s.pos.y = b.max.y;
        s.vel.y = 0;
        s.grounded = true;
      }
    } else {
      // Летимо вгору: голова вдарилась у низ боксу.
      const head = s.pos.y + PLAYER.height;
      const prevHead = prevY + PLAYER.height;
      if (prevHead <= b.min.y + EPS && head > b.min.y) {
        s.pos.y = b.min.y - PLAYER.height;
        s.vel.y = 0;
      }
    }
  }
  // Невелика «липкість» до землі, щоб на рівному grounded не мерехтів.
  if (!s.grounded && s.vel.y <= 0) {
    for (const b of boxes) {
      if (!circleOverlapsXZ(b, s.pos.x, s.pos.z, r)) continue;
      if (Math.abs(s.pos.y - b.max.y) < 0.02) {
        s.pos.y = b.max.y;
        s.grounded = true;
        s.vel.y = 0;
        break;
      }
    }
  }
}

function approach(v: number, target: number, delta: number) {
  return v < target ? Math.min(v + delta, target) : Math.max(v - delta, target);
}

export interface MoveEvents {
  jumped: boolean;
  landed: boolean;
  /** Вертикальна швидкість у момент приземлення (для «присідання» анімації). */
  landSpeed: number;
}

/**
 * Один крок фізики персонажа. Детермінований: однаковий ввід → однаковий результат.
 * speedScale дозволяє ботам ходити повільніше.
 */
export function movePlayer(
  s: MoveState,
  input: Pick<PlayerInput, 'forward' | 'right' | 'jump' | 'yaw'>,
  dt: number,
  boxes: readonly WorldBox[],
  speedScale = 1,
  airAccel: number = PLAYER.airAccel,
): MoveEvents {
  const ev: MoveEvents = { jumped: false, landed: false, landSpeed: 0 };
  const wasGrounded = s.grounded;

  // 1. Бажаний напрямок відносно камери.
  const f = forwardFromYaw(input.yaw);
  const rt = rightFromYaw(input.yaw);
  let wx = f.x * input.forward + rt.x * input.right;
  let wz = f.z * input.forward + rt.z * input.right;
  const wl = Math.hypot(wx, wz);
  if (wl > 1) {
    wx /= wl;
    wz /= wl;
  }
  const maxSpeed = PLAYER.maxSpeed * speedScale;
  const tx = wx * maxSpeed;
  const tz = wz * maxSpeed;

  // 2. Прискорення / гальмування. Окремо на землі та в повітрі.
  const hasInput = wl > 0.01;
  const accel = s.grounded ? (hasInput ? PLAYER.groundAccel : PLAYER.groundFriction) : hasInput ? airAccel : PLAYER.airFriction;
  // Ведемо вектор швидкості до цільового — дає плавний розгін і чітке гальмування.
  const dvx = tx - s.vel.x;
  const dvz = tz - s.vel.z;
  const dl = Math.hypot(dvx, dvz);
  if (dl > 0) {
    const step = Math.min(dl, accel * dt);
    s.vel.x += (dvx / dl) * step;
    s.vel.z += (dvz / dl) * step;
  }
  // Knockback може розігнати вище за maxSpeed — гасимо надлишок тертям.
  const hs = Math.hypot(s.vel.x, s.vel.z);
  if (hs > maxSpeed * 1.05 && s.grounded) {
    const ns = approach(hs, maxSpeed, PLAYER.groundFriction * dt);
    s.vel.x *= ns / hs;
    s.vel.z *= ns / hs;
  }

  // 3. Стрибок з буфером і «койот-часом».
  if (input.jump && !s.jumpHeld) s.jumpQueued = PLAYER.jumpBuffer;
  s.jumpHeld = input.jump;
  if (s.jumpQueued > 0 && (s.grounded || s.airTime < PLAYER.coyoteTime) && s.vel.y <= 0.01) {
    s.vel.y = PLAYER.jumpVelocity;
    s.grounded = false;
    s.airTime = PLAYER.coyoteTime;
    s.jumpQueued = 0;
    ev.jumped = true;
  }
  s.jumpQueued = Math.max(0, s.jumpQueued - dt);

  // 4. Гравітація. Коротший стрибок, якщо відпустити Space.
  const g = s.vel.y > 0 && !input.jump ? PLAYER.gravity * 1.6 : PLAYER.gravity;
  s.vel.y -= g * dt;
  if (s.vel.y < -40) s.vel.y = -40;

  // 5. Рух по осях з розв'язанням колізій.
  s.pos.x += s.vel.x * dt;
  s.pos.z += s.vel.z * dt;
  tryStepUp(s, boxes);
  resolveHorizontal(s, boxes);

  const prevY = s.pos.y;
  const vyBefore = s.vel.y;
  s.pos.y += s.vel.y * dt;
  resolveVertical(s, boxes, prevY);

  if (s.grounded) {
    if (!wasGrounded) {
      ev.landed = true;
      ev.landSpeed = -vyBefore;
    }
    s.airTime = 0;
  } else {
    s.airTime += dt;
  }
  return ev;
}

export interface RayHit {
  t: number;
  point: Vec3;
  normal: Vec3;
  /** Індекс цілі в масиві targets або -1, якщо влучили в геометрію світу. */
  target: number;
}

/** Raycast проти світу та хітбоксів цілей. Спільний для клієнта й сервера. */
export function raycastWorld(
  origin: Vec3,
  dir: Vec3,
  maxT: number,
  boxes: readonly AABB[],
  targets: readonly AABB[] = [],
): RayHit | null {
  let best = maxT;
  let hit: RayHit | null = null;
  const n = { x: 0, y: 0, z: 0 };
  const check = (b: AABB, idx: number) => {
    const t = rayAABB(origin, dir, b, best, n);
    if (t >= 0 && t < best) {
      best = t;
      hit = {
        t,
        point: { x: origin.x + dir.x * t, y: origin.y + dir.y * t, z: origin.z + dir.z * t },
        normal: { ...n },
        target: idx,
      };
    }
  };
  for (const b of boxes) check(b, -1);
  for (let i = 0; i < targets.length; i++) check(targets[i]!, i);
  return hit;
}

export function newMoveState(pos: Vec3): MoveState {
  return {
    pos: { ...pos },
    vel: { x: 0, y: 0, z: 0 },
    grounded: false,
    airTime: 0,
    jumpQueued: 0,
    jumpHeld: false,
  };
}
