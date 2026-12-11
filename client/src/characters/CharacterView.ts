import type * as THREE from 'three';

export interface AnimInput {
  /** Горизонтальна швидкість, м/с. */
  speed: number;
  /** Швидкість у локальних координатах персонажа: вперед (+) / праворуч (+). */
  localForward: number;
  localRight: number;
  grounded: boolean;
  vy: number;
  alive: boolean;
  pitch: number;
  /** 0..1 — готовність зброї (1 = можна стріляти). Предмет у руці «вискакує» при перезарядці. */
  ready: number;
  /** Зараз працює тяга польоту. */
  flying?: boolean;
}

/** Спільний інтерфейс для блокової та .glb-моделі. */
export interface CharacterView {
  /** Видимий зріст моделі, м (якщо відрізняється від стандартних 1.8). Камера відсувається пропорційно. */
  readonly visualHeight?: number;
  readonly root: THREE.Object3D;
  update(dt: number, a: AnimInput): void;
  shoot(): void;
  hit(): void;
  die(): void;
  /** Висота землі під персонажем (світова) — щоб калюжа/тінь лягали на підлогу, навіть якщо він у повітрі. */
  groundY?: number;
  respawn(): void;
  jump(): void;
  land(strength: number): void;
  /** Світова позиція дула зброї. */
  getMuzzle(out: THREE.Vector3): THREE.Vector3;
  /** Радість після вбивства. */
  celebrate?(): void;
  /** Світова точка вихлопу (сопло бочки) — звідти йде дим. null — диму немає. */
  getExhaust?(out: THREE.Vector3): THREE.Vector3 | null;
  /** Напрям, куди б'є струмінь із сопла (світові координати, нормований). */
  getExhaustDir?(out: THREE.Vector3): THREE.Vector3;
}

export const damp = (current: number, target: number, rate: number, dt: number) =>
  current + (target - current) * (1 - Math.exp(-rate * dt));
