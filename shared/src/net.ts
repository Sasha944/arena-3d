import type { CharId } from './characters';
import type { Team } from './types';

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
}

export interface NetSnapshot {
  /** Номер такту сервера. */
  t: number;
  fighters: NetFighter[];
}

/** Повідомлення клієнт → сервер. */
export const MSG_INPUT = 'in';
/** Клієнт → сервер: перейти в команду (у лобі). */
export const MSG_TEAM = 'team';
/** Клієнт → сервер: господар починає бій (порожні місця займають боти). */
export const MSG_START = 'start';
/** Сервер → клієнт: знімок стану бою. */
export const MSG_SNAP = 'snap';
/** Сервер → клієнт: склад кімнати й стадія. */
export const MSG_LOBBY = 'lobby';
