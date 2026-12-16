import { getChar, type CharId } from './characters';

/**
 * Суперсила Пінгвінатора — «кувирок»: двічі швидко натисни напрям (W W — уперед, S S — назад,
 * A A / D D — убік), і він згортається в кулю й котиться туди, швидше за біг, збиваючи
 * всіх, у кого влетить. Доступний не завжди: шкала заряджається з часом.
 * (Внутрішні назви лишились від «дзиґи»: spin / sp.)
 */
export const SPIN = {
  /** Скільки триває кувирок, с. */
  duration: 0.8,
  /** За скільки секунд шкала заряджається з нуля. */
  recharge: 8,
  /** Радіус «кулі» від центру, м. */
  radius: 1.05,
  /** Урон тому, в кого влетів (у % здоров'я) — один раз за кувирок. */
  damage: 22,
  /** Один і той самий боєць отримує удар не частіше, ніж раз на стільки секунд. */
  hitEvery: 1,
  /** Відкидання. */
  knock: 13,
  /** Множник швидкості руху, поки котиться. */
  speed: 2,
  /** Вікно подвійного натискання, с. */
  doubleTap: 0.3,
};

/** Напрям кувирка: 0 — немає, 1 — уперед, 2 — назад, 3 — ліворуч, 4 — праворуч. */
export type RollDir = 0 | 1 | 2 | 3 | 4;
/** [вперед, вправо] для кожного напрямку. */
export const ROLL_VEC: Record<number, [number, number]> = { 1: [1, 0], 2: [-1, 0], 3: [0, -1], 4: [0, 1] };
export const rollDir = (v: unknown): RollDir => (v === 1 || v === 2 || v === 3 || v === 4 ? v : 0);

export interface SpinState {
  /** Заряд шкали 0…1 (1 — можна). */
  charge: number;
  /** Скільки ще котиться, с (0 — ні). */
  t: number;
  /** Куди котиться. */
  dir: RollDir;
}

export const newSpin = (): SpinState => ({ charge: 0, t: 0, dir: 0 });

export const canSpin = (id: CharId) => !!getChar(id).spin;

/** Крок суперсили. trigger — напрям подвійного натискання цього такту (0 — не було). true — щойно почав. */
export function stepSpin(sp: SpinState, trigger: number, dt: number): boolean {
  if (sp.t > 0) {
    sp.t = Math.max(0, sp.t - dt);
    if (sp.t === 0) sp.dir = 0;
    return false;
  }
  sp.charge = Math.min(1, sp.charge + dt / SPIN.recharge);
  const d = rollDir(trigger);
  if (d && sp.charge >= 1) {
    sp.t = SPIN.duration;
    sp.dir = d;
    sp.charge = 0;
    return true;
  }
  return false;
}

/** Поки котиться — рух лише в напрямку кувирка (стрибати й кермувати мишею можна). */
export function rollInput<T extends { forward: number; right: number }>(sp: SpinState, input: T): T {
  if (sp.t <= 0 || !sp.dir) return input;
  const [f, r] = ROLL_VEC[sp.dir]!;
  return { ...input, forward: f, right: r };
}
