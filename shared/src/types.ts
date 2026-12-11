import type { CharId } from './characters';

export type Team = 'red' | 'blue';

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface AABB {
  min: Vec3;
  max: Vec3;
}

export type BoxKind =
  | 'floor' | 'wall' | 'pillar' | 'tier' | 'desk' | 'presidium' | 'stairs' | 'tribune' | 'lodge'
  // Майдан:
  | 'building' | 'monument' | 'tree' | 'kiosk' | 'snow' | 'post' | 'gift';

export interface WorldBox extends AABB {
  kind: BoxKind;
}

/** Ввід гравця за один тик. Саме його в майбутньому шлемо на сервер. */
export interface PlayerInput {
  seq: number;
  /** -1..1, вперед/назад. */
  forward: number;
  /** -1..1, праворуч/ліворуч. */
  right: number;
  jump: boolean;
  fire: boolean;
  yaw: number;
  pitch: number;
}

/** Стан руху, який симулює спільна фізика. */
export interface MoveState {
  pos: Vec3;
  vel: Vec3;
  grounded: boolean;
  /** Скільки часу минуло з останнього контакту з землею. */
  airTime: number;
  /** Скільки часу тому натиснули стрибок (для буфера). */
  jumpQueued: number;
  jumpHeld: boolean;
}

export interface PlayerState extends MoveState {
  id: string;
  name: string;
  team: Team;
  charId: CharId;
  yaw: number;
  pitch: number;
  hp: number;
  alive: boolean;
  kills: number;
  deaths: number;
  respawnIn: number;
}

export interface MapData {
  /** Яким будівником малювати карту на клієнті. */
  id: 'rada' | 'maidan';
  name: string;
  size: { x: number; z: number };
  wallHeight: number;
  boxes: WorldBox[];
  spawns: Record<Team, Vec3[]>;
  /** Точки патрулювання для ботів. */
  waypoints: Vec3[];
  /** Стеля для польоту (Санич). Якщо немає — FLY.ceiling. */
  flyCeiling?: number;
}
