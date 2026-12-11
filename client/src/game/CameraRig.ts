import * as THREE from 'three';
import { ARENA, CAMERA, PLAYER, rayAABB, type WorldBox } from '@arena/shared';
import { damp } from '../characters/CharacterView';

/**
 * Камера від третьої особи: позаду спини і трохи праворуч (over-the-shoulder).
 * Обертається навколо точки на рівні плечей; не проходить крізь стіни.
 */
/** Наскільки високо камера може піднятися над плечем, коли позаду стіна, м. */
const MAX_LIFT = 1.6;

export class CameraRig {
  readonly camera: THREE.PerspectiveCamera;
  private dist = 1;
  private pivotY = 0;
  private shake = 0;
  private kick = 0;
  private euler = new THREE.Euler(0, 0, 0, 'YXZ');
  private q = new THREE.Quaternion();
  private tmp = new THREE.Vector3();
  private fovBoost = 0;
  private lift = 0;
  private tmp2 = new THREE.Vector3();
  closeness = 0;
  /** Масштаб відстані камери: великий персонаж — камера далі й вище. Плавно підтягується. */
  private scale = 1;

  constructor(aspect: number) {
    this.camera = new THREE.PerspectiveCamera(CAMERA.fov, aspect, 0.05, 200);
  }

  addShake(amount: number) {
    this.shake = Math.min(1, this.shake + amount);
  }
  addKick(amount: number) {
    this.kick += amount;
  }

  update(dt: number, target: THREE.Vector3, yaw: number, pitch: number, speed: number, boxes: readonly WorldBox[], snap = false, wantScale = 1) {
    this.scale = snap ? wantScale : damp(this.scale, wantScale, 6, dt);
    const sc = this.scale;
    // Згладжуємо лише вертикаль (сходинки, приземлення), горизонталь — жорстко, щоб не було «гумки».
    const wantPivotY = target.y + CAMERA.pivotHeight * sc;
    this.pivotY = snap ? wantPivotY : damp(this.pivotY, wantPivotY, 16, dt);
    const pivot = this.tmp.set(target.x, this.pivotY, target.z);

    this.kick = damp(this.kick, 0, 12, dt);
    this.euler.set(pitch + this.kick, yaw, 0);
    this.q.setFromEuler(this.euler);

    const off = new THREE.Vector3(CAMERA.offset.x * sc, (CAMERA.offset.y - CAMERA.pivotHeight) * sc, CAMERA.offset.z * sc).applyQuaternion(this.q);
    const full = off.length();
    const dir = off.clone().divideScalar(full);

    // Колізія камери: промінь від плеча до бажаної позиції.
    const castFrom = (from: THREE.Vector3) => {
      let allowed = full;
      for (const b of boxes) {
        const t = rayAABB(from, dir, b, full);
        if (t >= 0 && t < allowed) allowed = t;
      }
      return Math.max(0.3, allowed - 0.25) / full;
    };
    const free = castFrom(pivot);

    // Біля стіни камера не «влазить» у спину, а піднімається вгору над головою:
    // що менше місця позаду, то вище. Так персонаж іде вниз кадру і все видно.
    let wantLift = (1 - free) * MAX_LIFT;
    if (wantLift > 0.01) {
      // Не пробиваємо стелю чи бокс над головою.
      const up = { x: 0, y: 1, z: 0 };
      for (const b of boxes) {
        const t = rayAABB(pivot, up, b, wantLift + 0.3);
        if (t >= 0) wantLift = Math.min(wantLift, Math.max(0, t - 0.3));
      }
    }
    this.lift = snap ? wantLift : damp(this.lift, wantLift, wantLift > this.lift ? 10 : 4, dt);
    const raised = this.tmp2.copy(pivot);
    raised.y += this.lift;
    const wantDist = castFrom(raised);
    // Наближаємось миттєво, віддаляємось плавно.
    this.dist = wantDist < this.dist || snap ? wantDist : damp(this.dist, wantDist, 6, dt);

    this.camera.position.copy(raised).addScaledVector(off, this.dist);
    // Не пробиваємо стелю (у польоті Санич під самим куполом).
    if (this.camera.position.y > ARENA.wallHeight - 0.35) this.camera.position.y = ARENA.wallHeight - 0.35;
    /** 0 — камера на звичайній відстані, 1 — впритул (можна приховати персонажа). */
    this.closeness = 1 - this.dist;

    // Тряска.
    this.shake = Math.max(0, this.shake - dt * 3.5);
    const s = this.shake * this.shake * 0.06;
    if (s > 0) {
      const t = performance.now() * 0.05;
      this.camera.position.x += Math.sin(t * 1.3) * s;
      this.camera.position.y += Math.sin(t * 1.7 + 1) * s;
    }
    this.camera.quaternion.copy(this.q);

    // Трохи ширший FOV на швидкості — посилює відчуття руху.
    this.fovBoost = damp(this.fovBoost, Math.min(speed / PLAYER.maxSpeed, 1) * 4, 6, dt);
    const fov = CAMERA.fov + this.fovBoost;
    if (Math.abs(this.camera.fov - fov) > 0.01) {
      this.camera.fov = fov;
      this.camera.updateProjectionMatrix();
    }
  }
}
