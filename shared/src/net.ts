import type { CharId } from './characters';
import type { Team } from './types';
import type { NetMatch } from './match';

/** Порт ігрового сервера локально. */
export const NET_PORT = 2567;
/** Назва кімнати бою на сервері Colyseus. */
export const ROOM_NAME = 'battle';
/** Скільки разів на секунду сервер розсилає знімок стану. */
export const SNAP_RATE = 20;

export type RoomMode = '1v1' | '2v2';

/** З чим гравець заходить у кімнату (mode — лише для того, хто її створює). */
export interface JoinOptions {
  name: string;
  charId: CharId;
  mode?: RoomMode;
}

/** Місце в кімнаті: гравець, бот або порожнє («Очікування…»). */
export interface LobbySlot {
  team: Team;
  /** sessionId гравця або id бота; null — місце вільне. */
  id: string | null;
  name: string;
  charId: CharId | null;
  bot: boolean;
}

export interface LobbyState {
  phase: 'lobby' | 'battle';
  mode: RoomMode;
  /** До скількох вбивств (1×1) / раундів (2×2) — обирає господар. */
  goal: number;
  /** Хто створив кімнату — лише він тисне «Почати». */
  host: string;
  slots: LobbySlot[];
}

/** Ввід за один такт (60/с). Клієнт шле пачками. */
export interface NetInput {
  seq: number;
  f: number;
  r: number;
  j: boolean;
  yaw: number;
  pitch: number;
  /** Подвійне натискання напрямку — кувирок (лише Пінгвінатор): 1 вперед, 2 назад, 3 ліво, 4 право. */
  sp?: number;
}

/** Стан одного бійця в знімку. Скорочені ключі — менше байтів. */
export interface NetFighter {
  id: string;
  name: string;
  charId: CharId;
  team: Team;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  yaw: number;
  pitch: number;
  g: boolean;
  /** Паливо польоту і чи летить. */
  fuel: number;
  fl: boolean;
  /** Решта стану руху — потрібна, щоб передбачення збігалося з сервером. */
  air: number;
  jq: number;
  jh: boolean;
  hp: number;
  alive: boolean;
  /** Останній врахований ввід цього гравця. */
  ack: number;
  /** Вбивства / смерті. */
  k: number;
  d: number;
  /** Номер «життя»: росте з кожним відродженням (клієнт так бачить, що боєць ожив). */
  life: number;
  /** Кувирок: скільки ще котиться (с), заряд шкали 0…1 і напрям. */
  sp: number;
  sc: number;
  sd: number;
}

export interface NetSnapshot {
  /** Номер такту сервера. */
  t: number;
  fighters: NetFighter[];
  /** Рахунок команд. */
  score: { red: number; blue: number };
  /** Раунд, стадія й переможець. */
  m: NetMatch;
}

/**
 * Клієнт → сервер: постріл. Клієнт каже лише, звідки й куди (приціл — його камера);
 * кулдаун, урон і заряд удару ногою сервер перевіряє й рахує сам.
 */
export interface NetFire {
  /** Звідки вилітає (рука / сопло) — сервер перевіряє, що це біля бійця. */
  x: number;
  y: number;
  z: number;
  /** Напрям польоту (одиничний вектор). */
  dx: number;
  dy: number;
  dz: number;
  /** Заряд удару ногою 0..1 (лише Чорний маг); нема — звичайний кидок. */
  kick?: number;
  /** Номер пострілу в клієнта (щоб свій снаряд не малювати двічі). */
  seq: number;
}

/** Сервер → клієнт: хтось вистрілив — малюємо снаряд. */
export interface NetShot {
  id: number;
  owner: string;
  seq: number;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  power: number;
  size: number;
  blast?: { radius: number; damage: number };
}

/** Сервер → клієнт: снаряд кудись врізався (ефекти) — і хто скільки отримав. */
export interface NetImpact {
  id: number;
  x: number;
  y: number;
  z: number;
  nx: number;
  ny: number;
  nz: number;
}

export interface NetHit {
  victim: string;
  /** Хто влучив; null — впав з карти. */
  shooter: string | null;
  amount: number;
  hp: number;
  killed: boolean;
  /** Напрям удару (для відкидання й ефектів). */
  dx: number;
  dz: number;
  splash: boolean;
}

/** Повідомлення клієнт → сервер. */
export const MSG_INPUT = 'in';
/** Клієнт → сервер: перейти в команду (у лобі). */
export const MSG_TEAM = 'team';
/** Клієнт → сервер: господар починає бій (порожні місця займають боти). */
export const MSG_START = 'start';
/** Клієнт → сервер: господар змінює, до скількох грати (у лобі). */
export const MSG_GOAL = 'goal';
/** Сервер → клієнт: знімок стану бою. */
export const MSG_SNAP = 'snap';
/** Сервер → клієнт: склад кімнати й стадія. */
export const MSG_LOBBY = 'lobby';
/** Клієнт → сервер: постріл. */
export const MSG_FIRE = 'fire';
/** Сервер → клієнт: снаряд вилетів / врізався / хтось отримав урон. */
export const MSG_SHOT = 'shot';
export const MSG_IMPACT = 'imp';
export const MSG_HIT = 'hit';
