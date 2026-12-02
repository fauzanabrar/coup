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

describe('Quick Play Matchmaking Queue', () => {
  test('default quick play wait timeout is 10 seconds', () => {
    expect(ROOM_CONFIG.QUICK_PLAY_WAIT_MS).toBe(10000);
  });

  test('fills with random bots (1-4) and starts match when no other player joins', async () => {
    clearAllRooms();
    const server = createCoupServer(0, { quickPlayWaitMs: 220, quickPlayRevealMs: 60, matchDelayScale: 0.2 });
    const wsUrl = `ws://127.0.0.1:${server.port}/ws`;
    const ws1 = new WebSocket(wsUrl);
    const q1 = createMessageQueue(ws1);

    try {
      await new Promise(res => (ws1.onopen = res));

      ws1.send(JSON.stringify({ type: CLIENT_MSG.QUICK_PLAY, playerName: 'SoloQuick' }));
      const joined = await q1.waitFor(m => m.type === SERVER_MSG.ROOM_JOINED);
      expect(joined.lobby.isQuickPlay).toBe(true);
      expect(joined.lobby.quickPlayActive).toBe(true);
      expect(joined.lobby.quickPlayTotalMs).toBe(220);
      expect(joined.lobby.players).toHaveLength(1);
      expect(joined.lobby.bots).toHaveLength(0);

      const botFillUpdate = await q1.waitFor(
        m => m.type === SERVER_MSG.LOBBY_UPDATE && m.bots.length >= 1 && m.bots.length <= 4,
        4000
      );
      expect(botFillUpdate.bots.length).toBeGreaterThanOrEqual(1);
      expect(botFillUpdate.bots.length).toBeLessThanOrEqual(4);
      expect(botFillUpdate.quickPlayActive).toBe(true);
      expect(botFillUpdate.inMatch).toBe(false);

      const startLobby = await q1.waitFor(
        m => m.type === SERVER_MSG.LOBBY_UPDATE && m.inMatch === true,
        4000
      );
      expect(startLobby.quickPlayActive).toBe(false);

      const sync = await q1.waitFor(
        m => m.type === SERVER_MSG.STATE_SYNC && m.state.players.length >= 2 && m.state.players[0].cards.length === 2,
        6000
      );
      expect(sync.state.players.length).toBe(1 + botFillUpdate.bots.length);
      expect(sync.state.players.filter(p => p.isHuman)).toHaveLength(1);

      ws1.send(JSON.stringify({ type: CLIENT_MSG.LEAVE_ROOM }));
    } finally {
      ws1.close();
      clearAllRooms();
      server.stop(true);
    }
  }, 15000);

  test('matches two players who click Quick Play within the wait window without adding bots', async () => {
    clearAllRooms();
    const server = createCoupServer(0, { quickPlayWaitMs: 350, quickPlayRevealMs: 60, matchDelayScale: 0.2 });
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

      ws1.send(JSON.stringify({ type: CLIENT_MSG.QUICK_PLAY, playerName: 'QuickOne' }));
      const j1 = await q1.waitFor(m => m.type === SERVER_MSG.ROOM_JOINED);

      ws2.send(JSON.stringify({ type: CLIENT_MSG.QUICK_PLAY, playerName: 'QuickTwo' }));
      const j2 = await q2.waitFor(m => m.type === SERVER_MSG.ROOM_JOINED);
      expect(j2.roomCode).toBe(j1.roomCode);
      expect(j2.mySeatId).toBe(2);

      const sync1 = await q1.waitFor(
        m => m.type === SERVER_MSG.STATE_SYNC && m.state.players.length === 2 && m.state.players[0].cards.length === 2,
        6000
      );
      expect(sync1.state.players.every(p => p.isHuman)).toBe(true);

      const sync2 = await q2.waitFor(
        m => m.type === SERVER_MSG.STATE_SYNC && m.state.players.length === 2 && m.state.players[1].cards.length === 2,
        6000
      );
      expect(sync2.state.players.every(p => p.isHuman)).toBe(true);

      ws1.send(JSON.stringify({ type: CLIENT_MSG.LEAVE_ROOM }));
      ws2.send(JSON.stringify({ type: CLIENT_MSG.LEAVE_ROOM }));
    } finally {
      ws1.close();
      ws2.close();
      clearAllRooms();
      server.stop(true);
    }
  }, 15000);

  test('cancelling Quick Play cleans up the queue cleanly without starting a phantom match', async () => {
    clearAllRooms();
    const server = createCoupServer(0, { quickPlayWaitMs: 250, quickPlayRevealMs: 50, matchDelayScale: 0.2 });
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

      await new Promise(res => setTimeout(res, 360));
      const health = await fetch(`http://127.0.0.1:${server.port}/health`).then(r => r.json());
      expect(health.rooms).toBe(0);
    } finally {
      ws1.close();
      clearAllRooms();
      server.stop(true);
    }
  }, 10000);
});
