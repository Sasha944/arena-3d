import { angleDelta } from './math';
import { ARENA } from './maps';
import { BOT } from './constants';
import type { PlayerInput, Vec3 } from './types';

/** Простий «мозок» манекена: патрулює між точками, повертається до гравця, якщо бачить. */
export class BotBrain {
  private wp: Vec3;
  private stuckT = 0;
  private checkPos: Vec3 = { x: 0, y: 0, z: 0 };
  private strafeT = 0;
  private strafe = 0;
  private wantJump = false;
  fireT: number = BOT.fireIntervalMax;
  /** Де приблизно суперник: бот частіше йде патрулювати в його бік (режим 1 на 1). */
  huntTarget: Vec3 | null = null;

  constructor() {
    this.wp = this.pickWaypoint();
  }

  private pickWaypoint(): Vec3 {
    const w = ARENA.waypoints;
    const h = this.huntTarget;
    if (h && Math.random() < 0.75) {
      // Точка поруч із суперником (з розкидом, щоб не бігти точно в нього).
      const tx = h.x + (Math.random() - 0.5) * 12;
      const tz = h.z + (Math.random() - 0.5) * 12;
      let best = w[0]!;
      let bd = Infinity;
      for (const p of w) {
        const d = (p.x - tx) ** 2 + (p.z - tz) ** 2;
        if (d < bd) {
          bd = d;
          best = p;
        }
      }
      return best;
    }
    return w[(Math.random() * w.length) | 0]!;
  }

  /**
   * seesTarget — позиція видимої цілі або null.
   * Повертає ввід (як у гравця), тож бот рухається тією самою фізикою.
   */
  think(pos: Vec3, yaw: number, dt: number, seesTarget: Vec3 | null): Pick<PlayerInput, 'forward' | 'right' | 'jump' | 'yaw' | 'pitch'> {
    let targetYaw = yaw;
    let forward = 0;
    let right = 0;
    let pitch = 0;

    if (seesTarget) {
      const dx = seesTarget.x - pos.x;
      const dz = seesTarget.z - pos.z;
      targetYaw = Math.atan2(-dx, -dz);
      const dist = Math.hypot(dx, dz);
      pitch = Math.atan2(seesTarget.y - pos.y, dist) * 0.5;
      this.strafeT -= dt;
      if (this.strafeT <= 0) {
        this.strafeT = 0.6 + Math.random() * 1.2;
        this.strafe = [-1, 0, 1][(Math.random() * 3) | 0]!;
      }
      right = this.strafe;
      forward = dist > 14 ? 1 : dist < 6 ? -0.6 : 0;
    } else {
      const dx = this.wp.x - pos.x;
      const dz = this.wp.z - pos.z;
      if (Math.hypot(dx, dz) < 1.2) this.wp = this.pickWaypoint();
      targetYaw = Math.atan2(-dx, -dz);
      // Йдемо вперед, лише коли приблизно дивимось у бік цілі.
      forward = Math.abs(angleDelta(yaw, targetYaw)) < 0.8 ? 1 : 0.2;
    }

    // Плавний поворот голови/тіла.
    const turn = angleDelta(yaw, targetYaw);
    const maxTurn = 5 * dt;
    const newYaw = yaw + Math.max(-maxTurn, Math.min(maxTurn, turn));

    // Застряг біля укриття — стрибаємо і беремо іншу точку.
    this.stuckT += dt;
    this.wantJump = false;
    if (this.stuckT > 1) {
      const moved = Math.hypot(pos.x - this.checkPos.x, pos.z - this.checkPos.z);
      if (moved < 0.6 && (forward !== 0 || right !== 0)) {
        this.wantJump = true;
        this.wp = this.pickWaypoint();
        this.strafe = -this.strafe;
      }
      this.checkPos = { ...pos };
      this.stuckT = 0;
    }

    return { forward, right, jump: this.wantJump, yaw: newYaw, pitch };
  }
}
