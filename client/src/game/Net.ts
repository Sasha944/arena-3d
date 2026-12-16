import { Client, type Room } from '@colyseus/sdk';
import { MSG_FIRE, MSG_GOAL, MSG_HIT, MSG_IMPACT, MSG_INPUT, MSG_LOBBY, MSG_SHOT, MSG_SNAP, MSG_START, MSG_TEAM, NET_PORT, ROOM_NAME, type JoinOptions, type LobbyState, type NetFire, type NetHit, type NetImpact, type NetInput, type NetShot, type NetSnapshot, type Team } from '@arena/shared';

/** Адреса сервера гри: зі змінної середовища (прод), інакше той самий хост, порт 2567 (розробка). */
/** Сервер гри в інтернеті (Railway). */
const PROD_SERVER = 'wss://arenaclient-production-a62947bd.up.railway.app';

export function serverUrl() {
  const env = import.meta.env.VITE_GAME_SERVER as string | undefined;
  if (env) return env;
  // Локально (npm run dev / по Wi‑Fi) — свій сервер на цьому ж компі; на сайті — сервер на Railway.
  const local = location.hostname === 'localhost' || /^(127\.|192\.168\.|10\.)/.test(location.hostname);
  if (!local) return PROD_SERVER;
  return `ws://${location.hostname}:${NET_PORT}`;
}

/**
 * З'єднання з кімнатою бою. Чесна схема: ми шлемо лише натискання (пачками раз на кадр),
 * сервер рахує все й присилає знімки стану.
 */
export class Net {
  readonly room: Room;
  /** Знімки, що прийшли, але ще не оброблені грою. */
  readonly inbox: { at: number; snap: NetSnapshot }[] = [];
  /** Ще не підтверджені сервером вводи — для передбачення й перерахунку. */
  readonly pending: NetInput[] = [];
  private outbox: NetInput[] = [];
  private seq = 0;
  onClose: (() => void) | null = null;
  /** Склад кімнати й стадія (лобі / бій). */
  lobby: LobbyState | null = null;
  onLobby: ((l: LobbyState) => void) | null = null;
  /** Події бою від сервера (у порядку приходу): постріли, влучання в стіну, урон. */
  readonly events: ({ t: 'shot'; m: NetShot } | { t: 'imp'; m: NetImpact } | { t: 'hit'; m: NetHit })[] = [];
  private fireSeq = 0;

  private constructor(room: Room) {
    this.room = room;
    room.onMessage(MSG_SNAP, (snap: NetSnapshot) => this.inbox.push({ at: performance.now(), snap }));
    room.onMessage(MSG_LOBBY, (l: LobbyState) => {
      this.lobby = l;
      this.onLobby?.(l);
    });
    room.onMessage(MSG_SHOT, (m: NetShot) => this.events.push({ t: 'shot', m }));
    room.onMessage(MSG_IMPACT, (m: NetImpact) => this.events.push({ t: 'imp', m }));
    room.onMessage(MSG_HIT, (m: NetHit) => this.events.push({ t: 'hit', m }));
    room.onLeave(() => this.onClose?.());
  }

  /** Створити нову кімнату або зайти в існуючу за кодом. */
  static async connect(opts: JoinOptions, code?: string): Promise<Net> {
    const client = new Client(serverUrl());
    const room = code ? await client.joinById(code, opts) : await client.create(ROOM_NAME, opts);
    return new Net(room);
  }

  get id() {
    return this.room.sessionId;
  }
  get code() {
    return this.room.roomId;
  }

  /** Ввід за один такт: запам'ятовуємо для перерахунку й кладемо у відправку. */
  push(i: Omit<NetInput, 'seq'>): NetInput {
    const inp: NetInput = { ...i, seq: ++this.seq };
    this.pending.push(inp);
    this.outbox.push(inp);
    return inp;
  }

  /** Раз на кадр: відправити накопичені вводи однією пачкою. */
  flush() {
    if (!this.outbox.length) return;
    this.room.send(MSG_INPUT, this.outbox);
    this.outbox = [];
  }

  /** Сервер врахував вводи до ack включно — їх більше не перераховуємо. */
  ack(seq: number) {
    let n = 0;
    while (n < this.pending.length && this.pending[n]!.seq <= seq) n++;
    if (n) this.pending.splice(0, n);
  }

  /** Постріл: звідки й куди; сервер сам вирішує, чи можна, і рахує урон. Повертає номер пострілу. */
  fire(f: Omit<NetFire, 'seq'>): number {
    const seq = ++this.fireSeq;
    this.room.send(MSG_FIRE, { ...f, seq });
    return seq;
  }

  /** Лобі: перейти в команду (разом з господарем — червоні, проти — сині). */
  team(t: Team) {
    this.room.send(MSG_TEAM, t);
  }

  /** Лобі: господар обирає, до скількох грати. */
  goal(n: number) {
    this.room.send(MSG_GOAL, n);
  }

  /** Лобі: господар починає бій. */
  start() {
    this.room.send(MSG_START);
  }

  get isHost() {
    return this.lobby?.host === this.id;
  }

  leave() {
    this.onClose = null;
    void this.room.leave(true);
  }
}
