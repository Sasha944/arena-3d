import { FLY, PLAYER } from './constants';
import { getChar, type CharId } from './characters';
import { movePlayer, type MoveEvents } from './physics';
import type { MoveState, PlayerInput, WorldBox } from './types';

/** Те, що крім фізики треба знати про рух бійця: паливо польоту. */
export interface FlyState {
  fuel: number;
  flying: boolean;
}

export type MoveInput = Pick<PlayerInput, 'forward' | 'right' | 'jump' | 'yaw'>;

/**
 * Один крок руху бійця: політ (Space у повітрі, поки є паливо) + ходьба/стрибок + стеля.
 * Однаково рахується в браузері (гра з ботами, передбачення онлайн) і на сервері.
 */
export function stepFighter(
  s: MoveState,
  fly: FlyState,
  charId: CharId,
  input: MoveInput,
  dt: number,
  boxes: readonly WorldBox[],
  opts: { speedFactor?: number; ceiling?: number } = {},
): MoveEvents {
  const ch = getChar(charId);
  const canFly = !!ch.canFly;
  fly.flying = canFly && input.jump && !s.grounded && fly.fuel > 0;
  if (fly.flying) {
    s.vel.y = Math.min(s.vel.y + FLY.thrust * dt, FLY.maxClimb);
    fly.fuel = Math.max(0, fly.fuel - dt);
  } else if (canFly) fly.fuel = Math.min(FLY.fuel, fly.fuel + (s.grounded ? FLY.regenGround : FLY.regenAir) * dt);

  const ev = movePlayer(s, input, dt, boxes, ch.speed * (opts.speedFactor ?? 1), canFly && !s.grounded ? FLY.airAccel : PLAYER.airAccel);
  const ceiling = opts.ceiling ?? FLY.ceiling;
  if (canFly && s.pos.y > ceiling) {
    s.pos.y = ceiling;
    if (s.vel.y > 0) s.vel.y = 0;
  }
  return ev;
}
