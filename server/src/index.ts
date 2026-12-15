import { defineRoom, defineServer } from 'colyseus';
import { NET_PORT, ROOM_NAME } from '@arena/shared';
import { BattleRoom } from './rooms/BattleRoom';

const server = defineServer({
  rooms: {
    [ROOM_NAME]: defineRoom(BattleRoom),
  },
});

const port = Number(process.env.PORT ?? NET_PORT);
// 0.0.0.0 — щоб хостинг (Railway) міг достукатися ззовні контейнера.
await server.listen(port, '0.0.0.0');
console.log(`[arena] сервер гри слухає ws://localhost:${port}`);
