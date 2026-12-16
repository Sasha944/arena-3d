import type { Team } from './types';

/**
 * Як рахується матч:
 * - 1×1 — «kills»: бійці відроджуються, перемагає той, хто першим набере N вбивств;
 * - 2×2 — «rounds»: у раунді без відроджень, раунд бере команда, що лишилась живою;
 *   перемагає та, що першою візьме N раундів.
 */
export type MatchKind = 'kills' | 'rounds';

/** До скількох грати (вибір у меню / лобі). */
export const GOAL_OPTIONS = [3, 5, 7, 9] as const;
export const DEFAULT_GOAL: Record<MatchKind, number> = { kills: 5, rounds: 3 };

/** Пауза після раунду (або останнього вбивства) — показуємо, хто взяв, далі новий раунд / підсумок. */
export const ROUND_PAUSE = 3;

export type MatchPhase = 'fight' | 'roundEnd' | 'over';

export function matchKind(mode: '1v1' | '2v2'): MatchKind {
  return mode === '2v2' ? 'rounds' : 'kills';
}

export function cleanGoal(v: unknown, kind: MatchKind): number {
  return GOAL_OPTIONS.includes(v as (typeof GOAL_OPTIONS)[number]) ? (v as number) : DEFAULT_GOAL[kind];
}

/** Стан матчу в знімку сервера. */
export interface NetMatch {
  kind: MatchKind;
  goal: number;
  round: number;
  phase: MatchPhase;
  /** Хто взяв останній раунд / матч; null — нічия (обидві команди полягли разом). */
  winner: Team | null;
}

export type MatchEvent = 'roundEnd' | 'newRound' | 'over' | null;

/** Правила матчу: одні й ті самі для гри з ботами (у браузері) і для сервера. */
export class MatchRules {
  score: Record<Team, number> = { red: 0, blue: 0 };
  round = 1;
  phase: MatchPhase = 'fight';
  winner: Team | null = null;
  private t = 0;

  constructor(
    readonly kind: MatchKind,
    readonly goal: number,
  ) {}

  /** Чи відроджуються загиблі (у раундах — ні, до кінця раунду). */
  get respawns() {
    return this.kind === 'kills';
  }

  /** Хтось загинув. killerTeam — команда вбивці (null — сам впав з карти). true — це було вирішальне вбивство. */
  onKill(victimTeam: Team, killerTeam: Team | null): boolean {
    if (this.phase !== 'fight' || this.kind !== 'kills') return false;
    // Падіння з карти (чи свій же вибух) — очко суперникам.
    const t: Team = killerTeam && killerTeam !== victimTeam ? killerTeam : victimTeam === 'red' ? 'blue' : 'red';
    this.score[t]++;
    if (this.score[t] < this.goal) return false;
    this.finishRound(t);
    return true;
  }

  /** Кожен такт: скільки живих у кожній команді. Повертає, що сталося. */
  step(dt: number, alive: Record<Team, number>): MatchEvent {
    if (this.phase === 'fight') {
      if (this.kind === 'rounds' && (alive.red === 0 || alive.blue === 0)) {
        const w: Team | null = alive.red === 0 && alive.blue === 0 ? null : alive.red === 0 ? 'blue' : 'red';
        if (w) this.score[w]++;
        this.finishRound(w);
        return 'roundEnd';
      }
      return null;
    }
    if (this.phase === 'roundEnd') {
      this.t -= dt;
      if (this.t > 0) return null;
      if (this.winner && this.score[this.winner] >= this.goal) {
        this.phase = 'over';
        return 'over';
      }
      this.round++;
      this.phase = 'fight';
      this.winner = null;
      return 'newRound';
    }
    return null;
  }

  private finishRound(w: Team | null) {
    this.winner = w;
    this.phase = 'roundEnd';
    this.t = ROUND_PAUSE;
  }

  snapshot(): NetMatch {
    return { kind: this.kind, goal: this.goal, round: this.round, phase: this.phase, winner: this.winner };
  }
}
