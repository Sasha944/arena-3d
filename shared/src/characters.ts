import { DAMAGE } from './damage';
/**
 * Персонажі й «скіли» — ті самі, що в «Потужній Битві», перенесені в 3D.
 * Кожен персонаж має свою зброю-снаряд.
 */
export type CharId = 'sanych' | 'lysyi' | 'kopach' | 'dykyi';
export type WeaponKind = 'flamingo' | 'egg' | 'shovel' | 'penguin';

export interface WeaponDef {
  kind: WeaponKind;
  name: string;
  /** Початкова швидкість снаряда, м/с. */
  speed: number;
  /** Гравітація для снаряда, м/с² (ракета майже летить прямо). */
  gravity: number;
  /** Снарядів за постріл і розкид між ними (градуси). */
  count: number;
  spread: number;
  /** Пауза між пострілами, с. */
  cooldown: number;
  /** Урон при прямому влучанні. */
  damage: number;
  /** Радіус вибуху (0 — без вибуху, лише пряме влучання). */
  blast: number;
  /** Урон у центрі вибуху (спадає до краю). */
  blastDamage: number;
  /** Сила відкидання. */
  knock: number;
  /** Чи відскакує від стін/підлоги. */
  bounce: boolean;
  /** Таймер вибуху, с (0 — вибух при першому зіткненні). */
  fuse: number;
  /** Радіус снаряда для колізій. */
  radius: number;
  spin: number;
}

export interface CharDef {
  id: CharId;
  name: string;
  tagline: string;
  /** Підпис у меню вибору (замість назви зброї). */
  subtitle?: string;
  weapon: WeaponKind;
  /** Множник швидкості руху. */
  speed: number;
  color: string;
  /** Вміє літати (Space у повітрі — тяга, витрачає паливо). */
  canFly?: boolean;
  /** Суперсила «дзиґа» (подвійне натискання напрямку). */
  spin?: boolean;
  /** Фрази над головою після вбивства. */
  taunts: string[];
  /** Озвучені фрази після вбивства (файли в client/public). Якщо є — замість табличок-фраз. Відсутні файли пропускаються. */
  voiceKill?: string[];
}

export const WEAPONS: Record<WeaponKind, WeaponDef> = {
  flamingo: {
    kind: 'flamingo', name: 'Ракета «Фламіндіч»', speed: 14, gravity: 1, count: 1, spread: 0, cooldown: 0.85,
    damage: DAMAGE.flamingo.hit, blast: 2.8, blastDamage: DAMAGE.flamingo.blast, knock: 7, bounce: false, fuse: 0, radius: 0.15, spin: 0,
  },
  egg: {
    kind: 'egg', name: 'Два яйця по 17 ₴', speed: 27, gravity: 2.5, count: 1, spread: 0, cooldown: 0.42,
    damage: DAMAGE.egg.hit, blast: 0, blastDamage: DAMAGE.egg.blast, knock: 2.5, bounce: false, fuse: 0, radius: 0.13, spin: 9,
  },
  shovel: {
    kind: 'shovel', name: 'Підкидна лопата', speed: 15, gravity: 6.5, count: 1, spread: 0, cooldown: 0.7,
    damage: DAMAGE.shovel.hit, blast: 0.9, blastDamage: DAMAGE.shovel.blast, knock: 11, bounce: false, fuse: 0, radius: 0.2, spin: 14,
  },
  // Великий пінгвін летить так швидко, що аж горить; вибухає при першому ж зіткненні.
  penguin: {
    kind: 'penguin', name: 'Палаючий пінгвін', speed: 34, gravity: 4, count: 1, spread: 0, cooldown: 1.2,
    damage: DAMAGE.penguin.hit, blast: 3.2, blastDamage: DAMAGE.penguin.blast, knock: 9, bounce: false, fuse: 0, radius: 0.5, spin: 11,
  },
};

export const CHARACTERS: CharDef[] = [
  { id: 'sanych', name: 'Воздухан', tagline: 'Потужноліт з бочки. Фламіндічі напоготові.', weapon: 'flamingo', speed: 0.92, color: '#ff7eb6', canFly: true, taunts: ['ПОТУЖНО!', 'Фламіндіч не мажe!', 'Наступний!', 'Злітаємо!'],
    // Фрази після вбивства (обирається випадково). Нові — додавай файлами voice/sanych-kill-N.m4a у цей список.
    voiceKill: ['voice/sanych-kill-1.m4a', 'voice/sanych-kill-2.m4a'] },
  { id: 'lysyi', name: 'Чорний маг', subtitle: 'Той шо яйця краде', tagline: 'Яйця по 17 ₴. Затисни мишку — удар з ноги з вихором.', weapon: 'egg', speed: 2, color: '#ffd54a', taunts: ['По 17 гривень!', 'Свіженькі!', 'Ще є два!'] },
  { id: 'kopach', name: 'Копач', tagline: 'Каска, окуляри, лопата. Дипломатія скінчилась.', weapon: 'shovel', speed: 1.02, color: '#9bd35a', taunts: ['Закопав!', 'Копаємо далі!', 'Дипломатія!'] },
  { id: 'dykyi', name: 'Пінгвінатор', subtitle: 'Палаючий пінгвін · кувирок', tagline: 'Швидкий товстун. Їсть пончик, кидає пінгвінів. Двічі натисни напрям — кувирок повітряною кулею.', weapon: 'penguin', speed: 1.6, color: '#5b8cff', spin: true, taunts: ['Ха-ха-ха!', 'Пінгвін прилетів!', 'Смачного!', 'Ще пончик!'] },
];

export const getChar = (id: CharId) => CHARACTERS.find((c) => c.id === id)!;
