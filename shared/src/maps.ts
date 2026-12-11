import type { MapData } from './types';
import { MAIDAN } from './maidan';
// import { RADA } from './arena';

/**
 * Активна карта. Щоб повернути залу Ради — розкоментуй імпорт RADA вище
 * і заміни MAIDAN на RADA тут. Зала Ради лишилась повністю (arena.ts + World.ts).
 */
export const ARENA: MapData = MAIDAN;
// export const ARENA: MapData = RADA;
