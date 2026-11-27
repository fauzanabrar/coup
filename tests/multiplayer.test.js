import { describe, test, expect } from 'bun:test';

import { getVisualSlot } from '../src/state/gameState.js';
import { CLIENT_MSG, SERVER_MSG } from '../src/network/protocol.js';
import { sanitizeStateForViewer } from '../server/multiplayerEngine.js';
import { createCoupServer } from '../server/index.js';

describe('Seat rotation & state sanitization', () => {
  test('getVisualSlot rotates seats so local player is always slot 1', () => {
    expect(getVisualSlot(1, { mySeatId: 1 })).toBe(1);
    expect(getVisualSlot(2, { mySeatId: 1 })).toBe(2);
    expect(getVisualSlot(3, { mySeatId: 1 })).toBe(3);
    expect(getVisualSlot(4, { mySeatId: 1 })).toBe(4);

    expect(getVisualSlot(3, { mySeatId: 3 })).toBe(1);
    expect(getVisualSlot(4, { mySeatId: 3 })).toBe(2);
    expect(getVisualSlot(1, { mySeatId: 3 })).toBe(3);
    expect(getVisualSlot(2, { mySeatId: 3 })).toBe(4);
  });

  test('sanitizeStateForViewer hides alive opponent cards and omits deck array', () => {
    const rawState = {
      matchId: 1,
      deck: ['BARON', 'SHADOW', 'COUNTESS'],
      turnIndex: 0,
      turnNumber: 1,
      matchOver: false,
      winnerId: null,
      logs: [],
      statsBySeat: {
        1: { humanChallengesWon: 1, humanChallengesLost: 0 },
        2: { humanChallengesWon: 0, humanChallengesLost: 1 }
      },
      podBadges: {},
      targetMark: null,
      players: [
        {
          id: 1,
          name: 'Alice',
          isHuman: true,
          connected: true,
          eliminated: false,
          coins: 2,
          cards: [
            { role: 'BARON', alive: true, revealed: false, ownerVisible: true },
            { role: 'SHADOW', alive: false, revealed: true, ownerVisible: true }
          ]
        },
        {
          id: 2,
          name: 'Bob',
          isHuman: true,
          connected: true,
          eliminated: false,
          coins: 3,
          cards: [
            { role: 'COUNTESS', alive: true, revealed: false, ownerVisible: true },
            { role: 'BANDITS', alive: false, revealed: true, ownerVisible: true }
          ]
        }
      ]
    };

    const viewForAlice = sanitizeStateForViewer(rawState, 1);
    expect(viewForAlice.deckCount).toBe(3);
    expect(viewForAlice.deck).toBeUndefined();
    // Alice sees both her own cards
    expect(viewForAlice.players[0].cards[0]).toEqual({ alive: true, revealed: true, role: 'BARON' });
    expect(viewForAlice.players[0].cards[1]).toEqual({ alive: false, revealed: true, role: 'SHADOW' });
    // Alice cannot see Bob's alive card, but can see Bob's dead card
    expect(viewForAlice.players[1].cards[0]).toEqual({ alive: true, revealed: false, role: null });
    expect(viewForAlice.players[1].cards[1]).toEqual({ alive: false, revealed: true, role: 'BANDITS' });
  });
});

function createMessageQueue(ws) {
  const queue = [];
  const waiters = [];

  ws.addEventListener('message', event => {
    const msg = JSON.parse(event.data);
    const waiterIdx = waiters.findIndex(w => w.predicate(msg));
    if (waiterIdx !== -1) {
      const [waiter] = waiters.splice(waiterIdx, 1);
      waiter.resolve(msg);
    } else {
      queue.push(msg);
    }
  });

  return {
    waitFor(predicate, timeoutMs = 6000) {
      const existingIdx = queue.findIndex(predicate);
      if (existingIdx !== -1) {
        return Promise.resolve(queue.splice(existingIdx, 1)[0]);
      }
      return new Promise((resolve, reject) => {
        const tid = setTimeout(() => {
          reject(new Error('Timed out waiting for WebSocket message'));
        }, timeoutMs);
        waiters.push({
          predicate,
          resolve: msg => {
            clearTimeout(tid);
            resolve(msg);
          }
        });
      });
    }
  };
}

describe('Bun WebSocket Multiplayer Integration', () => {
  test('serves static assets, /health, room creation, joining, and sanitized match start', async () => {
    const server = createCoupServer(0);
    const baseUrl = `http://127.0.0.1:${server.port}`;
    const wsUrl = `ws://127.0.0.1:${server.port}/ws`;

    const ws1 = new WebSocket(wsUrl);
    const ws2 = new WebSocket(wsUrl);
    const q1 = createMessageQueue(ws1);
    const q2 = createMessageQueue(ws2);

    try {
      await Promise.all([
        new Promise(res => (ws1.onopen = res)),
        new Promise(res => (ws2.onopen = res))
      ]);

      // 1. Player 1 creates room & disables AI bot fill
      ws1.send(JSON.stringify({ type: CLIENT_MSG.CREATE_ROOM, playerName: 'HostAlice' }));
      const joined1 = await q1.waitFor(m => m.type === SERVER_MSG.ROOM_JOINED);
      expect(joined1.mySeatId).toBe(1);
      expect(joined1.isHost).toBe(true);
      const roomCode = joined1.roomCode;

      ws1.send(JSON.stringify({ type: CLIENT_MSG.SET_ROOM_OPTIONS, fillWithBots: false }));
      await q1.waitFor(m => m.type === SERVER_MSG.LOBBY_UPDATE && m.fillWithBots === false);

      // 2. Player 2 joins the room
      ws2.send(JSON.stringify({ type: CLIENT_MSG.JOIN_ROOM, roomCode, playerName: 'GuestBob' }));
      const joined2 = await q2.waitFor(m => m.type === SERVER_MSG.ROOM_JOINED);
      expect(joined2.mySeatId).toBe(2);
      expect(joined2.roomCode).toBe(roomCode);

      // 3. Verify /health and static HTTP routes
      const healthRes = await fetch(`${baseUrl}/health`);
      expect(healthRes.status).toBe(200);
      const healthJson = await healthRes.json();
      expect(healthJson.ok).toBe(true);
      expect(healthJson.runtime).toBe('bun');
      expect(healthJson.rooms).toBeGreaterThanOrEqual(1);

      const indexRes = await fetch(`${baseUrl}/`);
      expect(indexRes.status).toBe(200);
      const clientRes = await fetch(`${baseUrl}/src/network/multiplayerClient.js`);
      expect(clientRes.status).toBe(200);
      // Ensure server files are NOT served over HTTP
      const secretRes = await fetch(`${baseUrl}/server/index.js`);
      expect(secretRes.status).toBe(404);

      // 4. Host starts the match and receives first turn prompt
      ws1.send(JSON.stringify({ type: CLIENT_MSG.START_MATCH }));
      const turnPrompt = await q1.waitFor(m => m.type === SERVER_MSG.PROMPT_TURN_ACTION, 8000);
      expect(turnPrompt.type).toBe(SERVER_MSG.PROMPT_TURN_ACTION);

      // Verify Bob received sanitized state where Alice's cards are hidden (role === null)
      const bobSync = await q2.waitFor(
        m => m.type === SERVER_MSG.STATE_SYNC && m.state.players[0].cards.length === 2 && m.state.players[1].cards[0].role !== null,
        6000
      );
      expect(bobSync.state.players[0].cards[0].role).toBeNull();
      expect(bobSync.state.players[1].cards[0].role).not.toBeNull();

      // 5. Player 1 performs INCOME and both see coins increase from 2 -> 3
      ws1.send(JSON.stringify({ type: CLIENT_MSG.TURN_ACTION, actionType: 'INCOME' }));
      const updatedSync = await q2.waitFor(
        m => m.type === SERVER_MSG.STATE_SYNC && m.state.players[0].coins === 3,
        6000
      );
      expect(updatedSync.state.players[0].coins).toBe(3);

      // Clean leave
      ws1.send(JSON.stringify({ type: CLIENT_MSG.LEAVE_ROOM }));
      ws2.send(JSON.stringify({ type: CLIENT_MSG.LEAVE_ROOM }));
    } finally {
      ws1.close();
      ws2.close();
      server.stop(true);
    }
  }, 15000);
});
