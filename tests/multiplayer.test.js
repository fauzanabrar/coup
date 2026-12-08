import { describe, test, expect } from 'bun:test';

import { SPEED_SCALE } from '../src/config/settings.js';
import { getVisualSlot } from '../src/state/gameState.js';
import { CLIENT_MSG, SERVER_MSG, ROOM_CONFIG } from '../src/network/protocol.js';
import { sanitizeStateForViewer, MultiplayerMatch } from '../server/multiplayerEngine.js';
import { clearAllRooms } from '../server/roomManager.js';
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

  test('getVisualSlot rotates 5-player tables clockwise around local player', () => {
    const fivePlayers = [{ id: 1 }, { id: 2 }, { id: 3 }, { id: 4 }, { id: 5 }];
    expect(getVisualSlot(1, { mySeatId: 1, players: fivePlayers })).toBe(1);
    expect(getVisualSlot(2, { mySeatId: 1, players: fivePlayers })).toBe(2);
    expect(getVisualSlot(5, { mySeatId: 1, players: fivePlayers })).toBe(5);

    expect(getVisualSlot(4, { mySeatId: 4, players: fivePlayers })).toBe(1);
    expect(getVisualSlot(5, { mySeatId: 4, players: fivePlayers })).toBe(2);
    expect(getVisualSlot(1, { mySeatId: 4, players: fivePlayers })).toBe(3);
    expect(getVisualSlot(2, { mySeatId: 4, players: fivePlayers })).toBe(4);
    expect(getVisualSlot(3, { mySeatId: 4, players: fivePlayers })).toBe(5);
  });

  test('getVisualSlot preserves sparse seat positions picked in the board lobby', () => {
    const sparsePlayers = [{ id: 1 }, { id: 4 }];
    expect(getVisualSlot(1, { mode: 'online', mySeatId: 1, players: sparsePlayers })).toBe(1);
    expect(getVisualSlot(4, { mode: 'online', mySeatId: 1, players: sparsePlayers })).toBe(4);

    const sparseFromSeat4 = [{ id: 1 }, { id: 4 }, { id: 5 }];
    expect(getVisualSlot(4, { mode: 'online', mySeatId: 4, players: sparseFromSeat4 })).toBe(1);
    expect(getVisualSlot(5, { mode: 'online', mySeatId: 4, players: sparseFromSeat4 })).toBe(2);
    expect(getVisualSlot(1, { mode: 'online', mySeatId: 4, players: sparseFromSeat4 })).toBe(3);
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
  test('default animation speed scale uses relaxed Normal (1.5x) and faster Fast (0.5x)', () => {
    expect(Object.keys(SPEED_SCALE)).toEqual(['normal', 'fast']);
    expect(SPEED_SCALE.normal).toBe(1.5);
    expect(SPEED_SCALE.fast).toBe(0.5);
    const prodMatch = new MultiplayerMatch(
      { code: 'PROD1', seats: [{ seatId: 1, name: 'A', connected: true }, { seatId: 2, name: 'B', connected: true }], bots: [] },
      { sendToSeat: () => {}, broadcast: () => {}, onMatchFinished: () => {} }
    );
    expect(prodMatch.delayScale).toBe(1.0);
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
    const server = createCoupServer(0, { matchDelayScale: 0.2 });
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

      // 5. In a 2-player game, first player starts with 1 coin; INCOME increases coins 1 -> 2
      ws1.send(JSON.stringify({ type: CLIENT_MSG.TURN_ACTION, actionType: 'INCOME' }));
      const updatedSync = await q2.waitFor(
        m => m.type === SERVER_MSG.STATE_SYNC && m.state.players[0].coins === 2,
        6000
      );
      expect(updatedSync.state.players[0].coins).toBe(2);

      // Clean leave
      ws1.send(JSON.stringify({ type: CLIENT_MSG.LEAVE_ROOM }));
      ws2.send(JSON.stringify({ type: CLIENT_MSG.LEAVE_ROOM }));
    } finally {
      ws1.close();
      ws2.close();
      server.stop(true);
    }
  }, 15000);

  test('separates Challenge window before Block window on targeted attacks (Steal)', async () => {
    const server = createCoupServer(0, { matchDelayScale: 0.2 });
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

      ws1.send(JSON.stringify({ type: CLIENT_MSG.CREATE_ROOM, playerName: 'Alice' }));
      const joined1 = await q1.waitFor(m => m.type === SERVER_MSG.ROOM_JOINED);
      ws1.send(JSON.stringify({ type: CLIENT_MSG.SET_ROOM_OPTIONS, fillWithBots: false }));
      await q1.waitFor(m => m.type === SERVER_MSG.LOBBY_UPDATE && m.fillWithBots === false);

      ws2.send(JSON.stringify({ type: CLIENT_MSG.JOIN_ROOM, roomCode: joined1.roomCode, playerName: 'Bob' }));
      await q2.waitFor(m => m.type === SERVER_MSG.ROOM_JOINED);

      ws1.send(JSON.stringify({ type: CLIENT_MSG.START_MATCH }));
      await q1.waitFor(m => m.type === SERVER_MSG.PROMPT_TURN_ACTION, 8000);

      // Alice declares STEAL targeting Bob
      ws1.send(JSON.stringify({ type: CLIENT_MSG.TURN_ACTION, actionType: 'STEAL', targetId: 2 }));

      // Step 1: Bob MUST first get a Challenge-only prompt (canChallenge=true, canBlock=false)
      const phase1Prompt = await q2.waitFor(m => m.type === SERVER_MSG.PROMPT_REACTION, 6000);
      expect(phase1Prompt.canChallenge).toBe(true);
      expect(phase1Prompt.canBlock).toBe(false);

      // Bob passes Step 1 (Challenge)
      ws2.send(JSON.stringify({ type: CLIENT_MSG.REACTION, decision: 'PASS' }));

      // Step 2: Bob then gets the Block prompt (canChallenge=false, canBlock=true)
      const phase2Prompt = await q2.waitFor(m => m.type === SERVER_MSG.PROMPT_REACTION, 6000);
      expect(phase2Prompt.canChallenge).toBe(false);
      expect(phase2Prompt.canBlock).toBe(true);
      expect(phase2Prompt.blockRoles).toEqual(['BANDITS', 'MAGICIAN']);

      // Bob blocks with BANDITS; Alice accepts block
      ws2.send(JSON.stringify({ type: CLIENT_MSG.REACTION, decision: 'BLOCK', role: 'BANDITS' }));
      const blockChallengePrompt = await q1.waitFor(m => m.type === SERVER_MSG.PROMPT_REACTION, 6000);
      expect(blockChallengePrompt.canChallenge).toBe(true);
      expect(blockChallengePrompt.canBlock).toBe(false);
      ws1.send(JSON.stringify({ type: CLIENT_MSG.REACTION, decision: 'PASS' }));

      // Turn advances cleanly to Bob
      const bobTurn = await q2.waitFor(m => m.type === SERVER_MSG.PROMPT_TURN_ACTION, 6000);
      expect(bobTurn.type).toBe(SERVER_MSG.PROMPT_TURN_ACTION);

      ws1.send(JSON.stringify({ type: CLIENT_MSG.LEAVE_ROOM }));
      ws2.send(JSON.stringify({ type: CLIENT_MSG.LEAVE_ROOM }));
    } finally {
      ws1.close();
      ws2.close();
      server.stop(true);
    }
  }, 20000);
});

describe('Official Coup Assassinate coin rules', () => {
  function setupDeterministicMatch(aliceCards, bobCards, onPrompt) {
    const room = {
      code: 'TST01',
      delayScale: 0.2,
      fillWithBots: false,
      lastMatchId: 0,
      seats: [
        { seatId: 1, name: 'Alice', connected: true },
        { seatId: 2, name: 'Bob', connected: true }
      ]
    };
    let match;
    const io = {
      sendToSeat: (seatId, type, payload) => {
        if (type.startsWith('PROMPT_')) {
          queueMicrotask(() => onPrompt(match, seatId, type, payload));
        }
      },
      broadcast: () => {},
      onMatchFinished: () => {}
    };
    match = new MultiplayerMatch(room, io);
    match.delay = () => Promise.resolve();
    match.state.players[0].coins = 4;
    match.state.players[0].cards = aliceCards.map(role => ({ role, alive: true, revealed: false, ownerVisible: true }));
    match.state.players[1].coins = 2;
    match.state.players[1].cards = bobCards.map(role => ({ role, alive: true, revealed: false, ownerVisible: true }));
    return match;
  }

  test('refunds 3 coins when Assassinate is invalidated by a successful Challenge', async () => {
    const match = setupDeterministicMatch(['BARON', 'COUNTESS'], ['BARON', 'MAGICIAN'], (m, seatId, type) => {
      if (type === SERVER_MSG.PROMPT_TURN_ACTION && seatId === 1) {
        m.handleInput(1, { type: CLIENT_MSG.TURN_ACTION, actionType: 'ASSASSINATE', targetId: 2 });
      } else if (type === SERVER_MSG.PROMPT_REACTION && seatId === 2) {
        m.handleInput(2, { type: CLIENT_MSG.REACTION, decision: 'CHALLENGE' });
      } else if (type === SERVER_MSG.PROMPT_SACRIFICE && seatId === 1) {
        m.handleInput(1, { type: CLIENT_MSG.SACRIFICE_CHOICE, cardIndex: 0 });
      }
    });

    await match.executeTurn();
    expect(match.state.players[0].coins).toBe(4);
    expect(match.state.players[0].cards.filter(c => c.alive)).toHaveLength(1);
    expect(match.state.players[1].cards.filter(c => c.alive)).toHaveLength(2);
  });

  test('keeps 3 coins spent when Assassinate is blocked by Countess', async () => {
    const match = setupDeterministicMatch(['SHADOW', 'BARON'], ['COUNTESS', 'MAGICIAN'], (m, seatId, type, payload) => {
      if (type === SERVER_MSG.PROMPT_TURN_ACTION && seatId === 1) {
        m.handleInput(1, { type: CLIENT_MSG.TURN_ACTION, actionType: 'ASSASSINATE', targetId: 2 });
      } else if (type === SERVER_MSG.PROMPT_REACTION && seatId === 2) {
        if (payload.canChallenge) {
          m.handleInput(2, { type: CLIENT_MSG.REACTION, decision: 'PASS' });
        } else if (payload.canBlock) {
          m.handleInput(2, { type: CLIENT_MSG.REACTION, decision: 'BLOCK', role: 'COUNTESS' });
        }
      } else if (type === SERVER_MSG.PROMPT_REACTION && seatId === 1) {
        m.handleInput(1, { type: CLIENT_MSG.REACTION, decision: 'PASS' });
      }
    });

    await match.executeTurn();
    expect(match.state.players[0].coins).toBe(1);
    expect(match.state.players[1].cards.filter(c => c.alive)).toHaveLength(2);
  });
});

describe('Room Lobby 2-5 Players & Host Bot Controls', () => {
  test('host can add/remove bots up to 5 players, requires >= 2 players to start, and can start 5-player match', async () => {
    const server = createCoupServer(0, { matchDelayScale: 0.2 });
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

      // 1. Host creates room (starts with 1 human, 0 bots)
      ws1.send(JSON.stringify({ type: CLIENT_MSG.CREATE_ROOM, playerName: 'HostOne' }));
      const joined1 = await q1.waitFor(m => m.type === SERVER_MSG.ROOM_JOINED);
      expect(joined1.lobby.players).toHaveLength(1);
      expect(joined1.lobby.bots).toHaveLength(0);
      expect(joined1.lobby.maxPlayers).toBe(5);
      expect(joined1.lobby.minPlayers).toBe(2);

      // 2. Starting alone with 0 bots is rejected (< 2 players)
      ws1.send(JSON.stringify({ type: CLIENT_MSG.START_MATCH }));
      const minErr = await q1.waitFor(m => m.type === SERVER_MSG.ERROR);
      expect(minErr.message).toContain('at least 2');

      // 3. Host adds 1 bot at explicit seatId 4 -> bot sits at seat 4; then removes it
      ws1.send(JSON.stringify({ type: CLIENT_MSG.ADD_BOT, seatId: 4 }));
      const afterAdd1 = await q1.waitFor(m => m.type === SERVER_MSG.LOBBY_UPDATE && m.bots.length === 1);
      expect(afterAdd1.bots[0].seatId).toBe(4);

      ws1.send(JSON.stringify({ type: CLIENT_MSG.REMOVE_BOT, seatId: 4 }));
      const afterRem1 = await q1.waitFor(m => m.type === SERVER_MSG.LOBBY_UPDATE && m.bots.length === 0);
      expect(afterRem1.bots).toHaveLength(0);

      // 4. Guest 2 joins, then Host fills remaining seats with bots -> 2 humans + 3 bots = 5 players
      ws2.send(JSON.stringify({ type: CLIENT_MSG.JOIN_ROOM, roomCode: joined1.roomCode, playerName: 'GuestTwo' }));
      await q2.waitFor(m => m.type === SERVER_MSG.ROOM_JOINED);

      ws1.send(JSON.stringify({ type: CLIENT_MSG.SET_ROOM_OPTIONS, fillWithBots: true }));
      const fullLobby = await q1.waitFor(
        m => m.type === SERVER_MSG.LOBBY_UPDATE && m.players.length === 2 && m.bots.length === 3
      );
      expect(fullLobby.bots.map(b => b.seatId)).toEqual([3, 4, 5]);

      // 5. Adding a 6th player (bot) is rejected
      ws1.send(JSON.stringify({ type: CLIENT_MSG.ADD_BOT }));
      const maxErr = await q1.waitFor(m => m.type === SERVER_MSG.ERROR);
      expect(maxErr.message).toContain('5');

      // 6. Start 5-player match and verify 5 players dealt 2 cards each (5 cards left in 15-card deck)
      ws1.send(JSON.stringify({ type: CLIENT_MSG.START_MATCH }));
      const fivePlayerSync = await q1.waitFor(
        m =>
          m.type === SERVER_MSG.STATE_SYNC &&
          m.state.players.length === 5 &&
          m.state.players.every(p => p.cards.length === 2),
        8000
      );
      expect(fivePlayerSync.state.players).toHaveLength(5);
      expect(fivePlayerSync.state.deckCount).toBe(5);

      ws1.send(JSON.stringify({ type: CLIENT_MSG.LEAVE_ROOM }));
      ws2.send(JSON.stringify({ type: CLIENT_MSG.LEAVE_ROOM }));
    } finally {
      ws1.close();
      ws2.close();
      server.stop(true);
    }
  }, 20000);
});

describe('Open Room List & Quick Play', () => {
  test('lists unstarted rooms via /rooms and WebSocket ROOM_LIST, and excludes started matches', async () => {
    clearAllRooms();
    const server = createCoupServer(0, { matchDelayScale: 0.2 });
    const baseUrl = `http://127.0.0.1:${server.port}`;
    const wsUrl = `ws://127.0.0.1:${server.port}/ws`;
    const wsObserver = new WebSocket(wsUrl);
    const wsHost = new WebSocket(wsUrl);
    const qObs = createMessageQueue(wsObserver);
    const qHost = createMessageQueue(wsHost);

    try {
      await Promise.all([
        new Promise(res => (wsObserver.onopen = res)),
        new Promise(res => (wsHost.onopen = res))
      ]);

      const initialList = await qObs.waitFor(m => m.type === SERVER_MSG.ROOM_LIST);
      expect(initialList.rooms).toEqual([]);

      // Host creates a room -> observer receives updated ROOM_LIST
      wsHost.send(JSON.stringify({ type: CLIENT_MSG.CREATE_ROOM, playerName: 'HostOne' }));
      const joined = await qHost.waitFor(m => m.type === SERVER_MSG.ROOM_JOINED);

      const listWithRoom = await qObs.waitFor(
        m => m.type === SERVER_MSG.ROOM_LIST && m.rooms.length === 1
      );
      expect(listWithRoom.rooms[0]).toMatchObject({
        roomCode: joined.roomCode,
        hostName: 'HostOne',
        playerCount: 1,
        botCount: 0,
        maxPlayers: 5,
        isFull: false
      });

      const httpRooms = await fetch(`${baseUrl}/rooms`).then(r => r.json());
      expect(httpRooms.ok).toBe(true);
      expect(httpRooms.rooms).toHaveLength(1);
      expect(httpRooms.rooms[0].roomCode).toBe(joined.roomCode);

      // Host adds a bot and starts the match -> started room disappears from open room list
      wsHost.send(JSON.stringify({ type: CLIENT_MSG.ADD_BOT }));
      const listWithBot = await qObs.waitFor(
        m => m.type === SERVER_MSG.ROOM_LIST && m.rooms.length === 1 && m.rooms[0].botCount === 1
      );
      expect(listWithBot.rooms[0].totalCount).toBe(2);

      wsHost.send(JSON.stringify({ type: CLIENT_MSG.START_MATCH }));
      await qObs.waitFor(m => m.type === SERVER_MSG.ROOM_LIST && m.rooms.length === 0, 6000);

      const httpRoomsAfterStart = await fetch(`${baseUrl}/rooms`).then(r => r.json());
      expect(httpRoomsAfterStart.rooms).toEqual([]);

      wsHost.send(JSON.stringify({ type: CLIENT_MSG.LEAVE_ROOM }));
    } finally {
      wsObserver.close();
      wsHost.close();
      clearAllRooms();
      server.stop(true);
    }
  }, 15000);

  test('Quick Play creates a new room with player as host when no open rooms exist', async () => {
    clearAllRooms();
    const server = createCoupServer(0, { matchDelayScale: 0.2 });
    const wsUrl = `ws://127.0.0.1:${server.port}/ws`;
    const ws1 = new WebSocket(wsUrl);
    const q1 = createMessageQueue(ws1);

    try {
      await new Promise(res => (ws1.onopen = res));

      ws1.send(JSON.stringify({ type: CLIENT_MSG.QUICK_PLAY, playerName: 'QuickHost' }));
      const joined = await q1.waitFor(m => m.type === SERVER_MSG.ROOM_JOINED);
      expect(joined.isHost).toBe(true);
      expect(joined.mySeatId).toBe(1);
      expect(joined.lobby.hostSeatId).toBe(1);
      expect(joined.lobby.players).toHaveLength(1);
      expect(joined.lobby.players[0].isHost).toBe(true);

      // Host can add a bot and start the match directly
      ws1.send(JSON.stringify({ type: CLIENT_MSG.ADD_BOT }));
      await q1.waitFor(m => m.type === SERVER_MSG.LOBBY_UPDATE && m.bots.length === 1);

      ws1.send(JSON.stringify({ type: CLIENT_MSG.START_MATCH }));
      const sync = await q1.waitFor(
        m => m.type === SERVER_MSG.STATE_SYNC && m.state.players.length === 2 && m.state.players[0].cards.length === 2,
        6000
      );
      expect(sync.state.players).toHaveLength(2);

      ws1.send(JSON.stringify({ type: CLIENT_MSG.LEAVE_ROOM }));
    } finally {
      ws1.close();
      clearAllRooms();
      server.stop(true);
    }
  }, 15000);

  test('Quick Play joins an available room from the list instead of creating a new one', async () => {
    clearAllRooms();
    const server = createCoupServer(0, { matchDelayScale: 0.2 });
    const wsUrl = `ws://127.0.0.1:${server.port}/ws`;
    const ws1 = new WebSocket(wsUrl);
    const ws2 = new WebSocket(wsUrl);
    const ws3 = new WebSocket(wsUrl);
    const q1 = createMessageQueue(ws1);
    const q2 = createMessageQueue(ws2);
    const q3 = createMessageQueue(ws3);

    try {
      await Promise.all([
        new Promise(res => (ws1.onopen = res)),
        new Promise(res => (ws2.onopen = res)),
        new Promise(res => (ws3.onopen = res))
      ]);

      // ws1 hosts via Quick Play (no rooms yet)
      ws1.send(JSON.stringify({ type: CLIENT_MSG.QUICK_PLAY, playerName: 'HostPlayer' }));
      const j1 = await q1.waitFor(m => m.type === SERVER_MSG.ROOM_JOINED);
      expect(j1.isHost).toBe(true);

      // ws2 joins via Quick Play -> lands in ws1's room as guest
      ws2.send(JSON.stringify({ type: CLIENT_MSG.QUICK_PLAY, playerName: 'QuickGuest' }));
      const j2 = await q2.waitFor(m => m.type === SERVER_MSG.ROOM_JOINED);
      expect(j2.roomCode).toBe(j1.roomCode);
      expect(j2.isHost).toBe(false);
      expect(j2.mySeatId).toBe(2);

      // Create a second open room and verify ws3 Quick Play picks one of the open rooms
      ws3.send(JSON.stringify({ type: CLIENT_MSG.CREATE_ROOM, playerName: 'SecondHost' }));
      const j3Create = await q3.waitFor(m => m.type === SERVER_MSG.ROOM_JOINED);
      expect(j3Create.roomCode).not.toBe(j1.roomCode);

      const ws4 = new WebSocket(wsUrl);
      const q4 = createMessageQueue(ws4);
      try {
        await new Promise(res => (ws4.onopen = res));
        ws4.send(JSON.stringify({ type: CLIENT_MSG.QUICK_PLAY, playerName: 'QuickRandom' }));
        const j4 = await q4.waitFor(m => m.type === SERVER_MSG.ROOM_JOINED);
        expect([j1.roomCode, j3Create.roomCode]).toContain(j4.roomCode);
        expect(j4.isHost).toBe(false);
        ws4.send(JSON.stringify({ type: CLIENT_MSG.LEAVE_ROOM }));
      } finally {
        ws4.close();
      }

      ws1.send(JSON.stringify({ type: CLIENT_MSG.LEAVE_ROOM }));
      ws2.send(JSON.stringify({ type: CLIENT_MSG.LEAVE_ROOM }));
      ws3.send(JSON.stringify({ type: CLIENT_MSG.LEAVE_ROOM }));
    } finally {
      ws1.close();
      ws2.close();
      ws3.close();
      clearAllRooms();
      server.stop(true);
    }
  }, 15000);

  test('Quick Play skips full (5/5) rooms and creates a new room as host', async () => {
    clearAllRooms();
    const server = createCoupServer(0, { matchDelayScale: 0.2 });
    const wsUrl = `ws://127.0.0.1:${server.port}/ws`;
    const sockets = Array.from({ length: 6 }, () => new WebSocket(wsUrl));
    const queues = sockets.map(createMessageQueue);

    try {
      await Promise.all(sockets.map(ws => new Promise(res => (ws.onopen = res))));

      // Player 1 creates a room; Players 2..5 fill all 5 human seats
      sockets[0].send(JSON.stringify({ type: CLIENT_MSG.CREATE_ROOM, playerName: 'P1' }));
      const j0 = await queues[0].waitFor(m => m.type === SERVER_MSG.ROOM_JOINED);
      for (let i = 1; i < 5; i++) {
        sockets[i].send(JSON.stringify({ type: CLIENT_MSG.JOIN_ROOM, roomCode: j0.roomCode, playerName: `P${i + 1}` }));
        await queues[i].waitFor(m => m.type === SERVER_MSG.ROOM_JOINED);
      }

      // Room is listed as full in /rooms
      const httpRooms = await fetch(`http://127.0.0.1:${server.port}/rooms`).then(r => r.json());
      expect(httpRooms.rooms).toHaveLength(1);
      expect(httpRooms.rooms[0].isFull).toBe(true);

      // Player 6 clicks Quick Play -> cannot join full room, so creates new room as host
      sockets[5].send(JSON.stringify({ type: CLIENT_MSG.QUICK_PLAY, playerName: 'P6' }));
      const j5 = await queues[5].waitFor(m => m.type === SERVER_MSG.ROOM_JOINED);
      expect(j5.roomCode).not.toBe(j0.roomCode);
      expect(j5.isHost).toBe(true);
      expect(j5.mySeatId).toBe(1);

      sockets.forEach(ws => ws.send(JSON.stringify({ type: CLIENT_MSG.LEAVE_ROOM })));
    } finally {
      sockets.forEach(ws => ws.close());
      clearAllRooms();
      server.stop(true);
    }
  }, 15000);

  test('leaving a Quick Play hosted room cleans it up from /rooms and /health', async () => {
    clearAllRooms();
    const server = createCoupServer(0, { matchDelayScale: 0.2 });
    const wsUrl = `ws://127.0.0.1:${server.port}/ws`;
    const ws1 = new WebSocket(wsUrl);
    const q1 = createMessageQueue(ws1);

    try {
      await new Promise(res => (ws1.onopen = res));

      ws1.send(JSON.stringify({ type: CLIENT_MSG.QUICK_PLAY, playerName: 'Quitter' }));
      await q1.waitFor(m => m.type === SERVER_MSG.ROOM_JOINED);

      ws1.send(JSON.stringify({ type: CLIENT_MSG.LEAVE_ROOM }));
      const closed = await q1.waitFor(m => m.type === SERVER_MSG.ROOM_CLOSED);
      expect(closed.reason).toBe('Left room.');

      const [health, roomsRes] = await Promise.all([
        fetch(`http://127.0.0.1:${server.port}/health`).then(r => r.json()),
        fetch(`http://127.0.0.1:${server.port}/rooms`).then(r => r.json())
      ]);
      expect(health.rooms).toBe(0);
      expect(roomsRes.rooms).toEqual([]);
    } finally {
      ws1.close();
      clearAllRooms();
      server.stop(true);
    }
  }, 10000);

  test('Quick Play skips rooms already in match and creates a new room as host', async () => {
    clearAllRooms();
    const server = createCoupServer(0, { matchDelayScale: 0.2 });
    const wsUrl = `ws://127.0.0.1:${server.port}/ws`;
    const wsHost = new WebSocket(wsUrl);
    const wsGuest = new WebSocket(wsUrl);
    const qHost = createMessageQueue(wsHost);
    const qGuest = createMessageQueue(wsGuest);

    try {
      await Promise.all([
        new Promise(res => (wsHost.onopen = res)),
        new Promise(res => (wsGuest.onopen = res))
      ]);

      wsHost.send(JSON.stringify({ type: CLIENT_MSG.CREATE_ROOM, playerName: 'BusyHost' }));
      const jHost = await qHost.waitFor(m => m.type === SERVER_MSG.ROOM_JOINED);
      wsHost.send(JSON.stringify({ type: CLIENT_MSG.ADD_BOT }));
      await qHost.waitFor(m => m.type === SERVER_MSG.LOBBY_UPDATE && m.bots.length === 1);
      wsHost.send(JSON.stringify({ type: CLIENT_MSG.START_MATCH }));
      await qHost.waitFor(m => m.type === SERVER_MSG.LOBBY_UPDATE && m.inMatch === true);

      // Guest clicks Quick Play while only an in-progress room exists -> creates a new room as host
      wsGuest.send(JSON.stringify({ type: CLIENT_MSG.QUICK_PLAY, playerName: 'FreshHost' }));
      const jGuest = await qGuest.waitFor(m => m.type === SERVER_MSG.ROOM_JOINED);
      expect(jGuest.roomCode).not.toBe(jHost.roomCode);
      expect(jGuest.isHost).toBe(true);
      expect(jGuest.mySeatId).toBe(1);

      wsHost.send(JSON.stringify({ type: CLIENT_MSG.LEAVE_ROOM }));
      wsGuest.send(JSON.stringify({ type: CLIENT_MSG.LEAVE_ROOM }));
    } finally {
      wsHost.close();
      wsGuest.close();
      clearAllRooms();
      server.stop(true);
    }
  }, 15000);

  test('host can toggle room between Public and Private; Private rooms hide from list/Quick Play and only accept room code joins', async () => {
    clearAllRooms();
    const server = createCoupServer(0, { matchDelayScale: 0.2 });
    const baseUrl = `http://127.0.0.1:${server.port}`;
    const wsUrl = `ws://127.0.0.1:${server.port}/ws`;
    const wsHost = new WebSocket(wsUrl);
    const wsGuest = new WebSocket(wsUrl);
    const wsQuick = new WebSocket(wsUrl);
    const qHost = createMessageQueue(wsHost);
    const qGuest = createMessageQueue(wsGuest);
    const qQuick = createMessageQueue(wsQuick);

    try {
      await Promise.all([
        new Promise(res => (wsHost.onopen = res)),
        new Promise(res => (wsGuest.onopen = res)),
        new Promise(res => (wsQuick.onopen = res))
      ]);

      // 1. Host creates a Private room directly with CREATE_ROOM (isPrivate: true)
      wsHost.send(JSON.stringify({ type: CLIENT_MSG.CREATE_ROOM, playerName: 'PrivHost', isPrivate: true }));
      const jHost = await qHost.waitFor(m => m.type === SERVER_MSG.ROOM_JOINED);
      expect(jHost.lobby.isPrivate).toBe(true);

      const httpRoomsInit = await fetch(`${baseUrl}/rooms`).then(r => r.json());
      expect(httpRoomsInit.rooms).toEqual([]);

      // 2. Host toggles room to Public -> appears in ROOM_LIST and /rooms
      wsHost.send(JSON.stringify({ type: CLIENT_MSG.SET_ROOM_OPTIONS, isPrivate: false }));
      const pubLobby = await qHost.waitFor(m => m.type === SERVER_MSG.LOBBY_UPDATE && m.isPrivate === false);
      expect(pubLobby.isPrivate).toBe(false);

      await qGuest.waitFor(m => m.type === SERVER_MSG.ROOM_LIST && m.rooms.some(r => r.roomCode === jHost.roomCode));

      // 3. Host toggles room back to Private -> disappears from ROOM_LIST and /rooms
      wsHost.send(JSON.stringify({ type: CLIENT_MSG.SET_ROOM_OPTIONS, isPrivate: true }));
      const privLobby = await qHost.waitFor(m => m.type === SERVER_MSG.LOBBY_UPDATE && m.isPrivate === true);
      expect(privLobby.isPrivate).toBe(true);

      await qGuest.waitFor(
        m => m.type === SERVER_MSG.ROOM_LIST && !m.rooms.some(r => r.roomCode === jHost.roomCode)
      );
      const httpRoomsPrivate = await fetch(`${baseUrl}/rooms`).then(r => r.json());
      expect(httpRoomsPrivate.rooms).toEqual([]);

      // 3. Quick Play skips the Private room and creates a separate Public room
      wsQuick.send(JSON.stringify({ type: CLIENT_MSG.QUICK_PLAY, playerName: 'QuickSeeker' }));
      const jQuick = await qQuick.waitFor(m => m.type === SERVER_MSG.ROOM_JOINED);
      expect(jQuick.roomCode).not.toBe(jHost.roomCode);
      expect(jQuick.isHost).toBe(true);
      expect(jQuick.lobby.isPrivate).toBe(false);
      wsQuick.send(JSON.stringify({ type: CLIENT_MSG.LEAVE_ROOM }));
      await qQuick.waitFor(m => m.type === SERVER_MSG.ROOM_CLOSED);

      // 4. Guest CAN still join the Private room by entering its room code
      wsGuest.send(JSON.stringify({ type: CLIENT_MSG.JOIN_ROOM, roomCode: jHost.roomCode, playerName: 'CodeFriend' }));
      const jGuest = await qGuest.waitFor(m => m.type === SERVER_MSG.ROOM_JOINED);
      expect(jGuest.roomCode).toBe(jHost.roomCode);
      expect(jGuest.isHost).toBe(false);
      expect(jGuest.lobby.isPrivate).toBe(true);

      // 5. Non-host guest cannot toggle privacy
      wsGuest.send(JSON.stringify({ type: CLIENT_MSG.SET_ROOM_OPTIONS, isPrivate: false }));
      const guestErr = await qGuest.waitFor(m => m.type === SERVER_MSG.ERROR);
      expect(guestErr.message).toContain('host');

      // 6. Host toggles room back to Public -> reappears in /rooms and ROOM_LIST
      wsHost.send(JSON.stringify({ type: CLIENT_MSG.SET_ROOM_OPTIONS, isPrivate: false }));
      await qHost.waitFor(m => m.type === SERVER_MSG.LOBBY_UPDATE && m.isPrivate === false);
      const httpRoomsPublic = await fetch(`${baseUrl}/rooms`).then(r => r.json());
      expect(httpRoomsPublic.rooms.map(r => r.roomCode)).toContain(jHost.roomCode);

      wsHost.send(JSON.stringify({ type: CLIENT_MSG.LEAVE_ROOM }));
      wsGuest.send(JSON.stringify({ type: CLIENT_MSG.LEAVE_ROOM }));
    } finally {
      wsHost.close();
      wsGuest.close();
      wsQuick.close();
      clearAllRooms();
      server.stop(true);
    }
  }, 15000);

  test('prevents host/player from re-joining their own active room via JOIN_ROOM or bouncing back via Quick Play', async () => {
    clearAllRooms();
    const server = createCoupServer(0, { matchDelayScale: 0.2 });
    const wsUrl = `ws://127.0.0.1:${server.port}/ws`;
    const wsHost = new WebSocket(wsUrl);
    const wsGuest = new WebSocket(wsUrl);
    const wsDup = new WebSocket(wsUrl);
    const qHost = createMessageQueue(wsHost);
    const qGuest = createMessageQueue(wsGuest);
    const qDup = createMessageQueue(wsDup);

    try {
      await Promise.all([
        new Promise(res => (wsHost.onopen = res)),
        new Promise(res => (wsGuest.onopen = res)),
        new Promise(res => (wsDup.onopen = res))
      ]);

      // 1. Host creates a room (and switches to Private)
      wsHost.send(JSON.stringify({ type: CLIENT_MSG.CREATE_ROOM, playerName: 'HostPlayer' }));
      const jHost = await qHost.waitFor(m => m.type === SERVER_MSG.ROOM_JOINED);

      wsHost.send(JSON.stringify({ type: CLIENT_MSG.SET_ROOM_OPTIONS, isPrivate: true }));
      await qHost.waitFor(m => m.type === SERVER_MSG.LOBBY_UPDATE && m.isPrivate === true);

      // 2. Host tries to JOIN_ROOM into their own room -> rejected
      wsHost.send(JSON.stringify({
        type: CLIENT_MSG.JOIN_ROOM,
        roomCode: jHost.roomCode,
        playerName: 'HostPlayer',
        playerToken: jHost.playerToken
      }));
      const selfErr = await qHost.waitFor(m => m.type === SERVER_MSG.ERROR);
      expect(selfErr.message).toContain('already in this room');

      // 3. Duplicated tab with active host token also cannot hijack/enter the active seat
      wsDup.send(JSON.stringify({
        type: CLIENT_MSG.JOIN_ROOM,
        roomCode: jHost.roomCode,
        playerName: 'HostPlayer',
        playerToken: jHost.playerToken
      }));
      const dupErr = await qDup.waitFor(m => m.type === SERVER_MSG.ERROR);
      expect(dupErr.message).toContain('already in this room');

      // 4. Switch room back to Public, Guest joins so room persists, then Host clicks Quick Play -> creates new room instead of re-entering own room
      wsHost.send(JSON.stringify({ type: CLIENT_MSG.SET_ROOM_OPTIONS, isPrivate: false }));
      await qHost.waitFor(m => m.type === SERVER_MSG.LOBBY_UPDATE && m.isPrivate === false);

      wsGuest.send(JSON.stringify({ type: CLIENT_MSG.JOIN_ROOM, roomCode: jHost.roomCode, playerName: 'GuestOne' }));
      await qGuest.waitFor(m => m.type === SERVER_MSG.ROOM_JOINED);

      wsHost.send(JSON.stringify({ type: CLIENT_MSG.QUICK_PLAY, playerName: 'HostPlayer' }));
      const jNew = await qHost.waitFor(m => m.type === SERVER_MSG.ROOM_JOINED);
      expect(jNew.roomCode).not.toBe(jHost.roomCode);
      expect(jNew.isHost).toBe(true);

      wsHost.send(JSON.stringify({ type: CLIENT_MSG.LEAVE_ROOM }));
      wsGuest.send(JSON.stringify({ type: CLIENT_MSG.LEAVE_ROOM }));
    } finally {
      wsHost.close();
      wsGuest.close();
      wsDup.close();
      clearAllRooms();
      server.stop(true);
    }
  }, 15000);

  test('players (host and guests) can move to empty seats immediately, and cannot move to occupied seats', async () => {
    clearAllRooms();
    const server = createCoupServer(0, { matchDelayScale: 0.2 });
    const wsUrl = `ws://127.0.0.1:${server.port}/ws`;
    const wsHost = new WebSocket(wsUrl);
    const wsGuest = new WebSocket(wsUrl);
    const qHost = createMessageQueue(wsHost);
    const qGuest = createMessageQueue(wsGuest);

    try {
      await Promise.all([
        new Promise(res => (wsHost.onopen = res)),
        new Promise(res => (wsGuest.onopen = res))
      ]);

      // 1. Host creates room (seat 1, avatar BARON) and Guest joins (seat 2, avatar COUNTESS)
      wsHost.send(JSON.stringify({ type: CLIENT_MSG.CREATE_ROOM, playerName: 'SeatHost', avatarId: 'BARON' }));
      const jHost = await qHost.waitFor(m => m.type === SERVER_MSG.ROOM_JOINED);
      expect(jHost.lobby.players[0].avatarId).toBe('BARON');

      wsGuest.send(JSON.stringify({
        type: CLIENT_MSG.JOIN_ROOM,
        roomCode: jHost.roomCode,
        playerName: 'SeatGuest',
        avatarId: 'COUNTESS'
      }));
      const jGuest = await qGuest.waitFor(m => m.type === SERVER_MSG.ROOM_JOINED);
      expect(jGuest.mySeatId).toBe(2);
      expect(jGuest.lobby.players.find(p => p.seatId === 2)?.avatarId).toBe('COUNTESS');

      // 2. Guest moves immediately to empty seat 4 -> avatarId stays COUNTESS
      wsGuest.send(JSON.stringify({ type: CLIENT_MSG.CHANGE_SEAT, seatId: 4 }));
      const guestChanged = await qGuest.waitFor(m => m.type === SERVER_MSG.SEAT_CHANGED);
      expect(guestChanged.mySeatId).toBe(4);
      expect(guestChanged.isHost).toBe(false);
      expect(guestChanged.lobby.players.find(p => p.seatId === 4)?.avatarId).toBe('COUNTESS');
      await qHost.waitFor(
        m => m.type === SERVER_MSG.LOBBY_UPDATE && m.players.some(p => p.name === 'SeatGuest' && p.seatId === 4 && p.avatarId === 'COUNTESS')
      );

      // 3. Guest updates profile avatar in Settings while in lobby -> broadcasts to room
      wsGuest.send(JSON.stringify({ type: CLIENT_MSG.UPDATE_PROFILE, avatarId: '3' }));
      await qHost.waitFor(
        m => m.type === SERVER_MSG.LOBBY_UPDATE && m.players.some(p => p.seatId === 4 && p.avatarId === '3')
      );

      // 4. Guest cannot move onto Host's occupied seat 1
      wsGuest.send(JSON.stringify({ type: CLIENT_MSG.CHANGE_SEAT, seatId: 1 }));
      const takenErr = await qGuest.waitFor(m => m.type === SERVER_MSG.ERROR);
      expect(takenErr.message).toContain('occupied');

      // 5. Host adds a bot at seat 5 -> Guest cannot move onto bot-occupied seat 5
      wsHost.send(JSON.stringify({ type: CLIENT_MSG.ADD_BOT, seatId: 5 }));
      await qGuest.waitFor(m => m.type === SERVER_MSG.LOBBY_UPDATE && m.bots.some(b => b.seatId === 5));

      wsGuest.send(JSON.stringify({ type: CLIENT_MSG.CHANGE_SEAT, seatId: 5 }));
      const botTakenErr = await qGuest.waitFor(m => m.type === SERVER_MSG.ERROR);
      expect(botTakenErr.message).toContain('occupied');

      // 6. Host moves from seat 1 to empty seat 3 while retaining host status and BARON avatar
      wsHost.send(JSON.stringify({ type: CLIENT_MSG.CHANGE_SEAT, seatId: 3 }));
      const hostChanged = await qHost.waitFor(m => m.type === SERVER_MSG.SEAT_CHANGED);
      expect(hostChanged.mySeatId).toBe(3);
      expect(hostChanged.isHost).toBe(true);
      expect(hostChanged.lobby.hostSeatId).toBe(3);
      expect(hostChanged.lobby.players.find(p => p.seatId === 3)?.avatarId).toBe('BARON');

      // 7. Start match -> seat IDs and avatarIds preserved in STATE_SYNC, and CHANGE_SEAT rejected mid-match
      wsHost.send(JSON.stringify({ type: CLIENT_MSG.START_MATCH }));
      const syncGuest = await qGuest.waitFor(
        m => m.type === SERVER_MSG.STATE_SYNC && m.state.players.length === 3 && m.state.players[0].cards.length === 2,
        6000
      );
      expect(syncGuest.mySeatId).toBe(4);
      expect(syncGuest.state.players.map(p => p.id)).toEqual([3, 4, 5]);
      expect(syncGuest.state.players.map(p => p.avatarId)).toEqual(['BARON', '3', '5']);

      wsGuest.send(JSON.stringify({ type: CLIENT_MSG.CHANGE_SEAT, seatId: 1 }));
      const midMatchErr = await qGuest.waitFor(m => m.type === SERVER_MSG.ERROR);
      expect(midMatchErr.message).toContain('running');

      wsHost.send(JSON.stringify({ type: CLIENT_MSG.LEAVE_ROOM }));
      wsGuest.send(JSON.stringify({ type: CLIENT_MSG.LEAVE_ROOM }));
    } finally {
      wsHost.close();
      wsGuest.close();
      clearAllRooms();
      server.stop(true);
    }
  }, 15000);

  test('chosen character avatarId stays fixed when moving seats, updates via UPDATE_PROFILE, and carries into match STATE_SYNC', async () => {
    clearAllRooms();
    const server = createCoupServer(0, { matchDelayScale: 0.2 });
    const wsUrl = `ws://127.0.0.1:${server.port}/ws`;
    const wsHost = new WebSocket(wsUrl);
    const wsGuest = new WebSocket(wsUrl);
    const qHost = createMessageQueue(wsHost);
    const qGuest = createMessageQueue(wsGuest);

    try {
      await Promise.all([
        new Promise(res => (wsHost.onopen = res)),
        new Promise(res => (wsGuest.onopen = res))
      ]);

      // 1. Host creates with BARON avatar; Guest joins with COUNTESS avatar
      wsHost.send(JSON.stringify({ type: CLIENT_MSG.CREATE_ROOM, playerName: 'BaronHost', avatarId: 'BARON' }));
      const jHost = await qHost.waitFor(m => m.type === SERVER_MSG.ROOM_JOINED);
      expect(jHost.lobby.players[0].avatarId).toBe('BARON');

      wsGuest.send(JSON.stringify({ type: CLIENT_MSG.JOIN_ROOM, roomCode: jHost.roomCode, playerName: 'CountessGuest', avatarId: 'COUNTESS' }));
      const jGuest = await qGuest.waitFor(m => m.type === SERVER_MSG.ROOM_JOINED);
      expect(jGuest.lobby.players.find(p => p.seatId === 2)?.avatarId).toBe('COUNTESS');

      // 2. Guest moves from seat 2 to seat 5 -> avatarId stays COUNTESS!
      wsGuest.send(JSON.stringify({ type: CLIENT_MSG.CHANGE_SEAT, seatId: 5 }));
      const guestMoved = await qGuest.waitFor(m => m.type === SERVER_MSG.SEAT_CHANGED);
      expect(guestMoved.mySeatId).toBe(5);
      expect(guestMoved.lobby.players.find(p => p.seatId === 5)?.avatarId).toBe('COUNTESS');

      // 3. Host moves from seat 1 to seat 3 -> avatarId stays BARON!
      wsHost.send(JSON.stringify({ type: CLIENT_MSG.CHANGE_SEAT, seatId: 3 }));
      const hostMoved = await qHost.waitFor(m => m.type === SERVER_MSG.SEAT_CHANGED);
      expect(hostMoved.mySeatId).toBe(3);
      expect(hostMoved.lobby.players.find(p => p.seatId === 3)?.avatarId).toBe('BARON');

      // 4. Guest changes character avatar in Settings -> UPDATE_PROFILE syncs to lobby
      wsGuest.send(JSON.stringify({ type: CLIENT_MSG.UPDATE_PROFILE, playerName: 'ShadowGuest', avatarId: 'SHADOW' }));
      const updatedLobby = await qHost.waitFor(
        m => m.type === SERVER_MSG.LOBBY_UPDATE && m.players.some(p => p.seatId === 5 && p.avatarId === 'SHADOW')
      );
      expect(updatedLobby.players.find(p => p.seatId === 5)?.name).toBe('ShadowGuest');

      // 5. Start match -> STATE_SYNC preserves chosen avatarIds and seat IDs
      wsHost.send(JSON.stringify({ type: CLIENT_MSG.START_MATCH }));
      const sync = await qGuest.waitFor(
        m => m.type === SERVER_MSG.STATE_SYNC && m.state.players.length === 2 && m.state.players[0].cards.length === 2,
        6000
      );
      expect(sync.state.players.find(p => p.id === 3)?.avatarId).toBe('BARON');
      expect(sync.state.players.find(p => p.id === 5)?.avatarId).toBe('SHADOW');

      wsHost.send(JSON.stringify({ type: CLIENT_MSG.LEAVE_ROOM }));
      wsGuest.send(JSON.stringify({ type: CLIENT_MSG.LEAVE_ROOM }));
    } finally {
      wsHost.close();
      wsGuest.close();
      clearAllRooms();
      server.stop(true);
    }
  }, 15000);
});

describe('Disconnect Grace Period, Offline Autopilot & OUT Bot Takeover', () => {
  test('uses fast AI autopilot on disconnect and lets player rejoin via /session within grace period', async () => {
    clearAllRooms();
    const server = createCoupServer(0, { matchDelayScale: 0.2, reconnectGraceMs: 4000 });
    const baseUrl = `http://127.0.0.1:${server.port}`;
    const wsUrl = `ws://127.0.0.1:${server.port}/ws`;
    const wsHost = new WebSocket(wsUrl);
    const wsGuest = new WebSocket(wsUrl);
    let wsHostRejoin = null;
    const qHost = createMessageQueue(wsHost);
    const qGuest = createMessageQueue(wsGuest);

    try {
      await Promise.all([
        new Promise(res => (wsHost.onopen = res)),
        new Promise(res => (wsGuest.onopen = res))
      ]);

      wsHost.send(JSON.stringify({ type: CLIENT_MSG.CREATE_ROOM, playerName: 'GraceHost' }));
      const jHost = await qHost.waitFor(m => m.type === SERVER_MSG.ROOM_JOINED);

      wsGuest.send(JSON.stringify({ type: CLIENT_MSG.JOIN_ROOM, roomCode: jHost.roomCode, playerName: 'GraceGuest' }));
      await qGuest.waitFor(m => m.type === SERVER_MSG.ROOM_JOINED);

      // While Host is connected, /session reports canRejoin=false (prevents duplicate tab hijack)
      const activeSess = await fetch(
        `${baseUrl}/session?roomCode=${jHost.roomCode}&token=${encodeURIComponent(jHost.playerToken)}`
      ).then(r => r.json());
      expect(activeSess.valid).toBe(true);
      expect(activeSess.connected).toBe(true);
      expect(activeSess.canRejoin).toBe(false);

      // Start match -> wait until Host gets TURN prompt
      wsHost.send(JSON.stringify({ type: CLIENT_MSG.START_MATCH }));
      await qHost.waitFor(m => m.type === SERVER_MSG.PROMPT_TURN_ACTION, 6000);

      // Host closes browser on their own turn
      wsHost.close();

      // Guest quickly sees Host offline (connected=false, isOut=false)
      const offlineSync = await qGuest.waitFor(
        m => m.type === SERVER_MSG.STATE_SYNC && m.state.players.some(p => p.id === 1 && p.connected === false && p.isOut === false),
        4000
      );
      expect(offlineSync.state.players.find(p => p.id === 1)?.isHuman).toBe(true);

      // /session now reports canRejoin=true & inMatch=true
      const rejoinSess = await fetch(
        `${baseUrl}/session?roomCode=${jHost.roomCode}&token=${encodeURIComponent(jHost.playerToken)}`
      ).then(r => r.json());
      expect(rejoinSess.valid).toBe(true);
      expect(rejoinSess.canRejoin).toBe(true);
      expect(rejoinSess.inMatch).toBe(true);

      // Autopilot resolves Host's turn swiftly (< 2s) and advances play without stalling for 22s!
      await qGuest.waitFor(
        m => m.type === SERVER_MSG.PROMPT_TURN_ACTION || m.type === SERVER_MSG.PROMPT_REACTION,
        3500
      );

      // Host reopens browser and reconnects within grace period
      wsHostRejoin = new WebSocket(wsUrl);
      const qHostRejoin = createMessageQueue(wsHostRejoin);
      await new Promise(res => (wsHostRejoin.onopen = res));
      wsHostRejoin.send(JSON.stringify({
        type: CLIENT_MSG.RECONNECT,
        roomCode: jHost.roomCode,
        playerToken: jHost.playerToken
      }));

      const rejoined = await qHostRejoin.waitFor(m => m.type === SERVER_MSG.ROOM_JOINED);
      expect(rejoined.mySeatId).toBe(1);
      expect(rejoined.isHost).toBe(true);

      const onlineAgain = await qGuest.waitFor(
        m => m.type === SERVER_MSG.STATE_SYNC && m.state.players.some(p => p.id === 1 && p.connected === true && p.isOut === false),
        4000
      );
      expect(onlineAgain.state.players.find(p => p.id === 1)?.connected).toBe(true);

      wsHostRejoin.send(JSON.stringify({ type: CLIENT_MSG.LEAVE_ROOM }));
      wsGuest.send(JSON.stringify({ type: CLIENT_MSG.LEAVE_ROOM }));
    } finally {
      wsHost.close();
      wsGuest.close();
      if (wsHostRejoin) wsHostRejoin.close();
      clearAllRooms();
      server.stop(true);
    }
  }, 15000);

  test('marks player OUT (Bot takeover) and migrates Host after grace period expiry', async () => {
    clearAllRooms();
    const server = createCoupServer(0, { matchDelayScale: 0.2, reconnectGraceMs: 250 });
    const baseUrl = `http://127.0.0.1:${server.port}`;
    const wsUrl = `ws://127.0.0.1:${server.port}/ws`;
    const wsHost = new WebSocket(wsUrl);
    const wsGuest = new WebSocket(wsUrl);
    let wsLate = null;
    const qHost = createMessageQueue(wsHost);
    const qGuest = createMessageQueue(wsGuest);

    try {
      await Promise.all([
        new Promise(res => (wsHost.onopen = res)),
        new Promise(res => (wsGuest.onopen = res))
      ]);

      wsHost.send(JSON.stringify({ type: CLIENT_MSG.CREATE_ROOM, playerName: 'OutHost' }));
      const jHost = await qHost.waitFor(m => m.type === SERVER_MSG.ROOM_JOINED);

      wsGuest.send(JSON.stringify({ type: CLIENT_MSG.JOIN_ROOM, roomCode: jHost.roomCode, playerName: 'StayGuest' }));
      await qGuest.waitFor(m => m.type === SERVER_MSG.ROOM_JOINED);

      wsHost.send(JSON.stringify({ type: CLIENT_MSG.START_MATCH }));
      await qHost.waitFor(m => m.type === SERVER_MSG.PROMPT_TURN_ACTION, 6000);

      // Host disconnects and does NOT return within 250ms grace window
      wsHost.close();

      const outSync = await qGuest.waitFor(
        m => m.type === SERVER_MSG.STATE_SYNC && m.state.players.some(p => p.id === 1 && p.isOut === true && p.isHuman === false),
        4000
      );
      expect(outSync.state.players.find(p => p.id === 1)?.connected).toBe(false);

      // Host role migrated to StayGuest (seat 2)
      const hostMigratedLobby = await qGuest.waitFor(
        m => m.type === SERVER_MSG.LOBBY_UPDATE && m.hostSeatId === 2 && m.players.length === 1,
        4000
      );
      expect(hostMigratedLobby.players[0].seatId).toBe(2);

      // Expired /session is no longer valid & late RECONNECT gets clear error
      const expiredSess = await fetch(
        `${baseUrl}/session?roomCode=${jHost.roomCode}&token=${encodeURIComponent(jHost.playerToken)}`
      ).then(r => r.json());
      expect(expiredSess.valid).toBe(false);
      expect(expiredSess.canRejoin).toBe(false);

      wsLate = new WebSocket(wsUrl);
      const qLate = createMessageQueue(wsLate);
      await new Promise(res => (wsLate.onopen = res));
      wsLate.send(JSON.stringify({
        type: CLIENT_MSG.RECONNECT,
        roomCode: jHost.roomCode,
        playerToken: jHost.playerToken
      }));
      const lateErr = await qLate.waitFor(m => m.type === SERVER_MSG.ERROR);
      expect(lateErr.message).toContain('OUT');

      wsGuest.send(JSON.stringify({ type: CLIENT_MSG.LEAVE_ROOM }));
    } finally {
      wsHost.close();
      wsGuest.close();
      if (wsLate) wsLate.close();
      clearAllRooms();
      server.stop(true);
    }
  }, 15000);

  test('cancels room cleanly when sole human disconnects and grace period expires', async () => {
    clearAllRooms();
    const server = createCoupServer(0, { matchDelayScale: 0.2, reconnectGraceMs: 200 });
    const baseUrl = `http://127.0.0.1:${server.port}`;
    const wsUrl = `ws://127.0.0.1:${server.port}/ws`;
    const ws = new WebSocket(wsUrl);
    const q = createMessageQueue(ws);

    try {
      await new Promise(res => (ws.onopen = res));
      ws.send(JSON.stringify({ type: CLIENT_MSG.CREATE_ROOM, playerName: 'SoloHuman' }));
      const joined = await q.waitFor(m => m.type === SERVER_MSG.ROOM_JOINED);

      ws.send(JSON.stringify({ type: CLIENT_MSG.ADD_BOT }));
      await q.waitFor(m => m.type === SERVER_MSG.LOBBY_UPDATE && m.bots.length === 1);

      ws.send(JSON.stringify({ type: CLIENT_MSG.START_MATCH }));
      await q.waitFor(m => m.type === SERVER_MSG.STATE_SYNC && m.state.players.length === 2, 5000);

      // Sole human disconnects; grace period holds room momentarily, then cleans it up
      ws.close();
      await new Promise(res => setTimeout(res, 60));
      const midHealth = await fetch(`${baseUrl}/health`).then(r => r.json());
      expect(midHealth.rooms).toBe(1);

      await new Promise(res => setTimeout(res, 250));
      const afterHealth = await fetch(`${baseUrl}/health`).then(r => r.json());
      expect(afterHealth.rooms).toBe(0);
    } finally {
      ws.close();
      clearAllRooms();
      server.stop(true);
    }
  }, 15000);

  test('intentional LEAVE_ROOM mid-match marks leaver OUT immediately and migrates Host', async () => {
    clearAllRooms();
    const server = createCoupServer(0, { matchDelayScale: 0.2 });
    const wsUrl = `ws://127.0.0.1:${server.port}/ws`;
    const wsHost = new WebSocket(wsUrl);
    const wsGuest = new WebSocket(wsUrl);
    const qHost = createMessageQueue(wsHost);
    const qGuest = createMessageQueue(wsGuest);

    try {
      await Promise.all([
        new Promise(res => (wsHost.onopen = res)),
        new Promise(res => (wsGuest.onopen = res))
      ]);

      wsHost.send(JSON.stringify({ type: CLIENT_MSG.CREATE_ROOM, playerName: 'QuittingHost' }));
      const jHost = await qHost.waitFor(m => m.type === SERVER_MSG.ROOM_JOINED);

      wsGuest.send(JSON.stringify({ type: CLIENT_MSG.JOIN_ROOM, roomCode: jHost.roomCode, playerName: 'RemainingGuest' }));
      await qGuest.waitFor(m => m.type === SERVER_MSG.ROOM_JOINED);

      wsHost.send(JSON.stringify({ type: CLIENT_MSG.START_MATCH }));
      await qHost.waitFor(m => m.type === SERVER_MSG.PROMPT_TURN_ACTION, 6000);

      wsHost.send(JSON.stringify({ type: CLIENT_MSG.LEAVE_ROOM }));
      await qHost.waitFor(m => m.type === SERVER_MSG.ROOM_CLOSED);

      const outSync = await qGuest.waitFor(
        m => m.type === SERVER_MSG.STATE_SYNC && m.state.players.some(p => p.id === 1 && p.isOut === true && p.isHuman === false),
        4000
      );
      expect(outSync.state.players.find(p => p.id === 1)?.connected).toBe(false);

      const lobbyUpdate = await qGuest.waitFor(
        m => m.type === SERVER_MSG.LOBBY_UPDATE && m.hostSeatId === 2 && m.players.length === 1,
        4000
      );
      expect(lobbyUpdate.hostSeatId).toBe(2);

      wsGuest.send(JSON.stringify({ type: CLIENT_MSG.LEAVE_ROOM }));
    } finally {
      wsHost.close();
      wsGuest.close();
      clearAllRooms();
      server.stop(true);
    }
  }, 15000);
});
