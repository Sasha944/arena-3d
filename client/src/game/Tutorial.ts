import { getChar, type CharId } from '@arena/shared';

/** Що рахуємо під час навчання (Game підкидає сюди події). */
export interface TutorialStats {
  /** Пройдено метрів. */
  move: number;
  /** Сумарний поворот камери, рад. */
  look: number;
  jump: number;
  /** Секунд у польоті. */
  fly: number;
  /** Влучань у манекен (будь-чим). */
  hits: number;
  /** Ударів ногою (відпущений заряд). */
  kicks: number;
  /** Влучань ударом ногою з повною силою. */
  fullKickHits: number;
  /** Кувирків (Пінгвінатор). */
  rolls: number;
  /** Влучань кувирком у манекен. */
  rollHits: number;
}

interface Step {
  title: string;
  text: string;
  keys: [string, string][];
  /** Коротка ціль у плашці вгорі під час виконання. */
  goal: string;
  metric: keyof TutorialStats;
  need: number;
  /** Як показувати прогрес: штуки чи відсотки (для метрів/секунд/кутів). */
  percent?: boolean;
}

const MOVE: Step = {
  title: 'Рух',
  text: 'Ходи клавішами WASD. Пройдись площею — подивись, що тут де.',
  keys: [['W A S D', 'Рух']],
  goal: 'Пройдись площею',
  metric: 'move',
  need: 12,
  percent: true,
};
const LOOK: Step = {
  title: 'Огляд',
  text: 'Мишею крутиш камеру й наводиш приціл. Оглянься навколо.',
  keys: [['Миша', 'Огляд і приціл']],
  goal: 'Оглянься мишею',
  metric: 'look',
  need: 4,
  percent: true,
};
const JUMP: Step = {
  title: 'Стрибок',
  text: 'Space — стрибок. Стрибни пару разів.',
  keys: [['Space', 'Стрибок']],
  goal: 'Стрибни',
  metric: 'jump',
  need: 2,
};

const STEPS: Partial<Record<CharId, Step[]>> = {
  sanych: [
    MOVE,
    LOOK,
    JUMP,
    {
      title: 'Політ',
      text: 'Воздухан літає на бочці. Стрибни й тримай Space — злетиш. Паливо видно справа внизу.',
      keys: [['Тримай Space', 'Політ']],
      goal: 'Протримайся в повітрі',
      metric: 'fly',
      need: 2,
      percent: true,
    },
    {
      title: 'Ракета',
      text: 'ЛКМ — пуск ракети «Фламіндіч». Наведи приціл на манекен і влуч.',
      keys: [['ЛКМ', 'Пуск ракети']],
      goal: 'Влуч у манекен',
      metric: 'hits',
      need: 3,
    },
  ],
  lysyi: [
    MOVE,
    LOOK,
    JUMP,
    {
      title: 'Кидок',
      text: 'Клік ЛКМ — Чорний маг замахується й кидає яйце рукою. Влуч у манекен.',
      keys: [['ЛКМ', 'Кидок яйця']],
      goal: 'Влуч яйцем у манекен',
      metric: 'hits',
      need: 3,
    },
    {
      title: 'Удар ногою',
      text: 'Затисни ЛКМ — він підкидає яйце, над головою росте шкала сили, навколо закручується вихор. Відпусти — і б’є з ноги.',
      keys: [['Тримай ЛКМ', 'Набрати силу'], ['Відпусти', 'Удар ногою']],
      goal: 'Зроби удар ногою',
      metric: 'kicks',
      need: 1,
    },
    {
      title: 'Повна сила',
      text: 'Чим довше тримаєш — тим більше яйце й сильніший удар, а в кінці вибух. Дотримай до повної шкали й влуч у манекен.',
      keys: [['Тримай ЛКМ', 'До повної шкали']],
      goal: 'Влуч ударом на повну силу',
      metric: 'fullKickHits',
      need: 1,
    },
  ],
  dykyi: [
    MOVE,
    LOOK,
    JUMP,
    {
      title: 'Кидок пінгвіна',
      text: 'ЛКМ — Пінгвінатор замахується й жбурляє пінгвіна. Той летить так швидко, що загоряється, а там, де впаде, — вибух і пір’я. Влуч у манекен.',
      keys: [['ЛКМ', 'Кинути пінгвіна']],
      goal: 'Влуч пінгвіном у манекен',
      metric: 'hits',
      need: 3,
    },
    {
      title: 'Кувирок',
      text: 'Двічі швидко натисни напрям — W W уперед, S S назад, A A чи D D убік — і він згорнеться в повітряну кулю й покотиться туди. Шкала «Кувирок» справа внизу — коли повна, можна.',
      keys: [['W W · S S · A A · D D', 'Кувирок у той бік']],
      goal: 'Зроби кувирок',
      metric: 'rolls',
      need: 2,
    },
    {
      title: 'Збий кувирком',
      text: 'Кувирок збиває з ніг і ранить того, у кого влетиш. Розженись кувирком прямо в манекен.',
      keys: [['W W', 'Кувирок уперед']],
      goal: 'Влети кувирком у манекен',
      metric: 'rollHits',
      need: 1,
    },
  ],
};

/**
 * Покрокове навчання: картка-підказка (гра стоїть) → «Вперед» → виконуєш → наступна картка.
 * Вигляд — як у паузи.
 */
export class Tutorial {
  readonly stats: TutorialStats = { move: 0, look: 0, jump: 0, fly: 0, hits: 0, kicks: 0, fullKickHits: 0, rolls: 0, rollHits: 0 };
  private steps: Step[];
  private idx = -1;
  private base = 0;
  private card: HTMLDivElement;
  private chip: HTMLDivElement;
  private doneT = -1;
  /** Відкрита картка — гра на паузі. */
  cardOpen = false;

  constructor(
    root: HTMLElement,
    readonly charId: CharId,
    private cb: { resume: () => void; exit: () => void; restart: () => void; pause: () => void },
  ) {
    this.steps = STEPS[charId] ?? [MOVE, LOOK, JUMP];
    this.card = document.createElement('div');
    this.card.className = 'overlay tut-card';
    this.chip = document.createElement('div');
    this.chip.className = 'tut-goal';
    this.chip.style.display = 'none';
    root.append(this.card, this.chip);
    this.next();
  }

  private next() {
    this.idx++;
    this.doneT = -1;
    this.chip.classList.remove('done');
    const st = this.steps[this.idx];
    if (!st) return this.finish();
    this.base = this.stats[st.metric];
    this.showCard(
      `Крок ${this.idx + 1} / ${this.steps.length}`,
      st.title,
      st.text,
      st.keys,
      `<button class="btn btn-primary" data-a="go">Вперед <i>→</i></button><button class="btn btn-ghost" data-a="exit">Вийти в меню</button>`,
    );
  }

  private finish() {
    const name = getChar(this.charId).name;
    const keys = this.steps.flatMap((s) => s.keys);
    this.showCard(
      'Навчання завершено',
      'Готово!',
      `${name} у твоїх руках. Далі — товариський бій з ботами.`,
      keys,
      `<button class="btn btn-primary" data-a="exit">В меню <i>→</i></button><button class="btn btn-ghost" data-a="restart">Пройти ще раз</button>`,
    );
  }

  private showCard(kicker: string, title: string, text: string, keys: [string, string][], btns: string) {
    this.card.innerHTML = `<div class="card">
      <div class="pause-left">
        <small class="pause-kicker">${kicker}</small>
        <h1>${title}</h1>
        <p class="tut-text">${text}</p>
        <div class="pause-btns">${btns}</div>
      </div>
      <dl class="pause-keys">${keys.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('')}</dl>
    </div>`;
    for (const b of this.card.querySelectorAll<HTMLElement>('[data-a]')) {
      b.addEventListener('click', () => {
        const a = b.dataset.a;
        if (a === 'go') this.start();
        else if (a === 'exit') this.cb.exit();
        else if (a === 'restart') this.cb.restart();
      });
    }
    this.cardOpen = true;
    this.card.style.display = 'flex';
    this.chip.style.display = 'none';
    this.cb.pause();
  }

  /** «Вперед»: ховаємо картку, гра йде, вгорі — ціль кроку. */
  private start() {
    const st = this.steps[this.idx]!;
    this.cardOpen = false;
    this.card.style.display = 'none';
    this.chip.style.display = '';
    this.chip.innerHTML = `<small>Крок ${this.idx + 1} / ${this.steps.length} · ${st.title}</small>
      <b>${st.goal}</b><span class="tut-bar"><i></i></span><em></em>`;
    this.cb.resume();
    this.update(0);
  }

  /** Щокадру: прогрес кроку; виконано — коротке «✓» і наступна картка. */
  update(dt: number) {
    if (this.cardOpen) return;
    const st = this.steps[this.idx];
    if (!st) return;
    if (this.doneT >= 0) {
      this.doneT += dt;
      if (this.doneT > 1.1) this.next();
      return;
    }
    const got = Math.min(st.need, this.stats[st.metric] - this.base);
    const k = got / st.need;
    const bar = this.chip.querySelector<HTMLElement>('.tut-bar i');
    if (bar) bar.style.width = `${k * 100}%`;
    const em = this.chip.querySelector('em');
    if (em) em.textContent = st.percent ? `${Math.round(k * 100)}%` : `${Math.floor(got)} / ${st.need}`;
    if (k >= 1) {
      this.doneT = 0;
      this.chip.classList.add('done');
      const b = this.chip.querySelector('b');
      if (b) b.textContent = '✓ Виконано';
    }
  }

  destroy() {
    this.card.remove();
    this.chip.remove();
  }
}
