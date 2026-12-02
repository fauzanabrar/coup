/**
 * In-memory Room Manager for Bun Multiplayer Coup.
 * Handles room creation, joining, reconnection tokens, lobby options, and match lifecycle.
 */

import { ROOM_CONFIG, SERVER_MSG } from '../src/network/protocol.js';
import { MultiplayerMatch } from './multiplayerEngine.js';

const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const AI_PERSONALITIES = ['bluffer', 'cautious', 'analytical'];
const rooms = new Map(); // code -> room

function send(ws, type, payload = {}) {
  if (!ws) return;
  try {
    ws.send(JSON.stringify({ type, ...payload }));
  } catch (_) {
    // Ignore disconnected socket
  }
}

function generateRoomCode() {
  for (let attempt = 0; attempt < 20; attempt++) {
    let code = '';
    for (let i = 0; i < ROOM_CONFIG.ROOM_CODE_LENGTH; i++) {
      code += CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)];
    }
    if (!rooms.has(code)) return code;
  }
  return `C${Date.now().toString(36).slice(-4).toUpperCase()}`;
}

function generateToken() {
  return crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

function sanitizeName(name, fallback) {
  const clean = String(name || '').trim().slice(0, 14);
  return clean || fallback;
}

function buildLobbyPayload(room) {
  const quickPlayTotalMs = room.quickPlayWaitMs || ROOM_CONFIG.QUICK_PLAY_WAIT_MS;
  const quickPlayRemainingMs = room.quickPlayDeadline
    ? Math.max(0, room.quickPlayDeadline - Date.now())
    : 0;

  return {
    roomCode: room.code,
    hostSeatId: room.hostSeatId,
    maxPlayers: ROOM_CONFIG.MAX_PLAYERS,
    minPlayers: ROOM_CONFIG.MIN_TOTAL_PLAYERS_TO_START,
    fillWithBots: room.bots.length > 0,
    isQuickPlay: Boolean(room.isQuickPlay),
    quickPlayActive: Boolean(room.isQuickPlay && !room.match),
    quickPlayRemainingMs,
    quickPlayTotalMs,
    inMatch: Boolean(room.match && !room.match.state.matchOver),
    players: room.seats.map(s => ({
      seatId: s.seatId,
      name: s.name,
      connected: s.connected,
      isHost: s.seatId === room.hostSeatId
    })),
    bots: room.bots.map(b => ({
      seatId: b.seatId,
      name: b.name,
      personality: b.personality
    }))
  };
}

function clearQuickPlayTimers(room) {
  if (!room) return;
  if (room.quickPlayTimer) {
    clearTimeout(room.quickPlayTimer);
    room.quickPlayTimer = null;
  }
  if (room.quickPlayLaunchTimer) {
    clearTimeout(room.quickPlayLaunchTimer);
    room.quickPlayLaunchTimer = null;
  }
  room.quickPlayDeadline = null;
}

function getOpenSeatIds(room) {
  const usedIds = new Set([
    ...room.seats.map(s => s.seatId),
    ...room.bots.map(b => b.seatId)
  ]);
  const open = [];
  for (let id = 1; id <= ROOM_CONFIG.MAX_PLAYERS; id++) {
    if (!usedIds.has(id)) open.push(id);
  }
  return open;
}

function getNextOpenSeatId(room) {
  return getOpenSeatIds(room)[0] ?? null;
}

function findOpenQuickPlayRoom() {
  const now = Date.now();
  for (const room of rooms.values()) {
    if (
      room.isQuickPlay &&
      !room.match &&
      room.quickPlayTimer &&
      room.quickPlayDeadline &&
      now < room.quickPlayDeadline &&
      room.seats.some(s => s.connected) &&
      room.seats.length < ROOM_CONFIG.MAX_PLAYERS
    ) {
      return room;
    }
  }
  return null;
}

function getNextHumanSeatId(room) {
  const humanIds = new Set(room.seats.map(s => s.seatId));
  const botIds = new Set(room.bots.map(b => b.seatId));
  for (let id = 1; id <= ROOM_CONFIG.MAX_PLAYERS; id++) {
    if (!humanIds.has(id) && !botIds.has(id)) return id;
  }
  // If all remaining slots are occupied by bots, replace the last bot to make room for a friend
  if (room.bots.length > 0) {
    const displaced = room.bots.pop();
    return displaced.seatId;
  }
  return null;
}

function broadcastRoom(room, type, payload = {}) {
  for (const seat of room.seats) {
    if (seat.ws) send(seat.ws, type, payload);
  }
}

function broadcastLobby(room) {
  broadcastRoom(room, SERVER_MSG.LOBBY_UPDATE, buildLobbyPayload(room));
}

function detachSocketFromCurrentRoom(ws) {
  if (!ws?.data?.roomCode) return;
  leaveRoom(ws, true);
}

export function createRoom(ws, playerName, options = {}) {
  detachSocketFromCurrentRoom(ws);

  const code = generateRoomCode();
  const token = generateToken();
  const seat = {
    seatId: 1,
    name: sanitizeName(playerName, 'Player 1'),
    token,
    ws,
    connected: true
  };

  const room = {
    code,
    hostSeatId: 1,
    isQuickPlay: false,
    delayScale: typeof options.delayScale === 'number' ? options.delayScale : 1.0,
    quickPlayTimer: null,
    quickPlayLaunchTimer: null,
    quickPlayDeadline: null,
    fillWithBots: false,
    seats: [seat],
    bots: [],
    match: null,
    lastMatchId: 0
  };
  rooms.set(code, room);

  ws.data = { roomCode: code, seatId: 1, playerToken: token };

  send(ws, SERVER_MSG.ROOM_JOINED, {
    roomCode: code,
    mySeatId: 1,
    playerToken: token,
    isHost: true,
    lobby: buildLobbyPayload(room)
  });
}

export function joinRoom(ws, rawCode, playerName, existingToken = null) {
  const code = String(rawCode || '').trim().toUpperCase();
  const room = rooms.get(code);
  if (!room) {
    send(ws, SERVER_MSG.ERROR, { message: `Room "${code}" not found.` });
    return;
  }

  // Reconnect if token matches an existing seat
  if (existingToken) {
    const existingSeat = room.seats.find(s => s.token === existingToken);
    if (existingSeat) {
      attachReconnectedSeat(ws, room, existingSeat);
      return;
    }
  }

  if (room.match && !room.match.state.matchOver) {
    send(ws, SERVER_MSG.ERROR, { message: 'Match already in progress in this room.' });
    return;
  }

  if (room.isQuickPlay && !room.match) {
    send(ws, SERVER_MSG.ERROR, { message: 'This room is a Quick Play matchmaking queue.' });
    return;
  }

  if (room.seats.length >= ROOM_CONFIG.MAX_PLAYERS) {
    send(ws, SERVER_MSG.ERROR, { message: `Room is full (${ROOM_CONFIG.MAX_PLAYERS}/${ROOM_CONFIG.MAX_PLAYERS} players).` });
    return;
  }

  detachSocketFromCurrentRoom(ws);

  const nextSeatId = getNextHumanSeatId(room);
  if (!nextSeatId) {
    send(ws, SERVER_MSG.ERROR, { message: `Room is full (${ROOM_CONFIG.MAX_PLAYERS}/${ROOM_CONFIG.MAX_PLAYERS} players).` });
    return;
  }
  room.fillWithBots = room.bots.length > 0;

  const token = generateToken();
  const seat = {
    seatId: nextSeatId,
    name: sanitizeName(playerName, `Player ${nextSeatId}`),
    token,
    ws,
    connected: true
  };

  room.seats.push(seat);
  room.seats.sort((a, b) => a.seatId - b.seatId);

  ws.data = { roomCode: code, seatId: nextSeatId, playerToken: token };

  send(ws, SERVER_MSG.ROOM_JOINED, {
    roomCode: code,
    mySeatId: nextSeatId,
    playerToken: token,
    isHost: nextSeatId === room.hostSeatId,
    lobby: buildLobbyPayload(room)
  });
  broadcastLobby(room);
}

function attachReconnectedSeat(ws, room, seat) {
  detachSocketFromCurrentRoom(ws);
  seat.ws = ws;
  seat.connected = true;
  ws.data = { roomCode: room.code, seatId: seat.seatId, playerToken: seat.token };

  if (room.match) {
    const p = room.match.getPlayer(seat.seatId);
    if (p) p.connected = true;
  }

  send(ws, SERVER_MSG.ROOM_JOINED, {
    roomCode: room.code,
    mySeatId: seat.seatId,
    playerToken: seat.token,
    isHost: seat.seatId === room.hostSeatId,
    lobby: buildLobbyPayload(room)
  });
  broadcastLobby(room);

  if (room.match) {
    room.match.syncSeat(seat.seatId);
  }
}

export function reconnectToRoom(ws, rawCode, token) {
  const code = String(rawCode || '').trim().toUpperCase();
  const room = rooms.get(code);
  if (!room) {
    send(ws, SERVER_MSG.ERROR, { message: `Room "${code}" no longer exists.` });
    return;
  }
  const seat = room.seats.find(s => s.token === token);
  if (!seat) {
    send(ws, SERVER_MSG.ERROR, { message: 'Session expired. Please join with a name.' });
    return;
  }
  attachReconnectedSeat(ws, room, seat);
}

function launchMatch(room) {
  if (!room || room.seats.length === 0) return;
  clearQuickPlayTimers(room);
  room.isQuickPlay = false;

  if (room.match) {
    room.match.cancel();
  }

  const match = new MultiplayerMatch(room, {
    sendToSeat: (seatId, type, payload) => {
      const targetSeat = room.seats.find(s => s.seatId === seatId);
      if (targetSeat?.ws) send(targetSeat.ws, type, payload);
    },
    broadcast: (type, payload) => broadcastRoom(room, type, payload),
    onMatchFinished: () => broadcastLobby(room)
  });

  room.match = match;
  broadcastLobby(room);
  match.start();
}

function finalizeQuickPlayRoom(code) {
  const room = rooms.get(code);
  if (!room || room.match) return;

  if (room.quickPlayTimer) {
    clearTimeout(room.quickPlayTimer);
    room.quickPlayTimer = null;
  }
  room.quickPlayDeadline = null;

  // Drop seats that disconnected before matchmaking finalized
  room.seats = room.seats.filter(s => s.connected && s.ws);
  if (room.seats.length === 0) {
    clearQuickPlayTimers(room);
    rooms.delete(code);
    return;
  }
  if (!room.seats.some(s => s.seatId === room.hostSeatId)) {
    room.hostSeatId = room.seats[0].seatId;
  }

  // If 2+ human players joined within the 10s wait, start match directly with them
  if (room.seats.length >= ROOM_CONFIG.MIN_TOTAL_PLAYERS_TO_START) {
    launchMatch(room);
    return;
  }

  // No other player entered -> add a random number of AI bots (1..4)
  const openSeatIds = getOpenSeatIds(room);
  if (openSeatIds.length === 0) {
    launchMatch(room);
    return;
  }

  for (let i = openSeatIds.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [openSeatIds[i], openSeatIds[j]] = [openSeatIds[j], openSeatIds[i]];
  }

  const botCount = Math.floor(Math.random() * openSeatIds.length) + 1;
  const chosenSeats = openSeatIds.slice(0, botCount);
  chosenSeats.forEach(seatId => {
    const personality = AI_PERSONALITIES[Math.floor(Math.random() * AI_PERSONALITIES.length)];
    room.bots.push({
      seatId,
      name: `Bot ${seatId}`,
      personality
    });
  });
  room.bots.sort((a, b) => a.seatId - b.seatId);
  room.fillWithBots = room.bots.length > 0;
  broadcastLobby(room);

  const revealMs = typeof room.quickPlayRevealMs === 'number'
    ? room.quickPlayRevealMs
    : ROOM_CONFIG.QUICK_PLAY_REVEAL_MS;

  if (revealMs <= 0) {
    launchMatch(room);
  } else {
    room.quickPlayLaunchTimer = setTimeout(() => {
      const current = rooms.get(code);
      if (!current || current.match || current.seats.length === 0) return;
      current.quickPlayLaunchTimer = null;
      launchMatch(current);
    }, revealMs);
  }
}

export function quickPlay(ws, playerName, options = {}) {
  const waitMs = typeof options.waitMs === 'number' ? options.waitMs : ROOM_CONFIG.QUICK_PLAY_WAIT_MS;
  const revealMs = typeof options.revealMs === 'number' ? options.revealMs : ROOM_CONFIG.QUICK_PLAY_REVEAL_MS;

  detachSocketFromCurrentRoom(ws);

  const existing = findOpenQuickPlayRoom();
  if (existing) {
    const nextSeatId = getNextHumanSeatId(existing);
    if (nextSeatId) {
      const token = generateToken();
      const seat = {
        seatId: nextSeatId,
        name: sanitizeName(playerName, `Player ${nextSeatId}`),
        token,
        ws,
        connected: true
      };
      existing.seats.push(seat);
      existing.seats.sort((a, b) => a.seatId - b.seatId);
      ws.data = { roomCode: existing.code, seatId: nextSeatId, playerToken: token };

      send(ws, SERVER_MSG.ROOM_JOINED, {
        roomCode: existing.code,
        mySeatId: nextSeatId,
        playerToken: token,
        isHost: nextSeatId === existing.hostSeatId,
        lobby: buildLobbyPayload(existing)
      });
      broadcastLobby(existing);

      if (existing.seats.length >= ROOM_CONFIG.MAX_PLAYERS) {
        finalizeQuickPlayRoom(existing.code);
      }
      return;
    }
  }

  const code = generateRoomCode();
  const token = generateToken();
  const seat = {
    seatId: 1,
    name: sanitizeName(playerName, 'Player 1'),
    token,
    ws,
    connected: true
  };

  const room = {
    code,
    hostSeatId: 1,
    isQuickPlay: true,
    delayScale: typeof options.delayScale === 'number' ? options.delayScale : 1.0,
    quickPlayWaitMs: waitMs,
    quickPlayRevealMs: revealMs,
    quickPlayDeadline: Date.now() + waitMs,
    quickPlayTimer: null,
    quickPlayLaunchTimer: null,
    fillWithBots: false,
    seats: [seat],
    bots: [],
    match: null,
    lastMatchId: 0
  };
  rooms.set(code, room);

  ws.data = { roomCode: code, seatId: 1, playerToken: token };
  room.quickPlayTimer = setTimeout(() => finalizeQuickPlayRoom(code), waitMs);

  send(ws, SERVER_MSG.ROOM_JOINED, {
    roomCode: code,
    mySeatId: 1,
    playerToken: token,
    isHost: true,
    lobby: buildLobbyPayload(room)
  });
}

export function setRoomOptions(ws, msg) {
  const room = rooms.get(ws?.data?.roomCode);
  if (!room || ws.data.seatId !== room.hostSeatId) return;
  if (room.isQuickPlay && !room.match) return;
  if (room.match && !room.match.state.matchOver) return;
  if (typeof msg.fillWithBots === 'boolean') {
    if (msg.fillWithBots) {
      while (room.seats.length + room.bots.length < ROOM_CONFIG.MAX_PLAYERS) {
        const seatId = getNextOpenSeatId(room);
        if (!seatId) break;
        room.bots.push({
          seatId,
          name: `Bot ${seatId}`,
          personality: AI_PERSONALITIES[room.bots.length % AI_PERSONALITIES.length]
        });
      }
      room.bots.sort((a, b) => a.seatId - b.seatId);
    } else {
      room.bots = [];
    }
    room.fillWithBots = room.bots.length > 0;
    broadcastLobby(room);
  }
}

export function addBotToRoom(ws, requestedPersonality = null, requestedSeatId = null) {
  const room = rooms.get(ws?.data?.roomCode);
  if (!room) return;
  if (room.isQuickPlay && !room.match) return;
  if (ws.data.seatId !== room.hostSeatId) {
    send(ws, SERVER_MSG.ERROR, { message: 'Only the host can add bots.' });
    return;
  }
  if (room.match && !room.match.state.matchOver) {
    send(ws, SERVER_MSG.ERROR, { message: 'Cannot change bots while match is running.' });
    return;
  }
  if (room.seats.length + room.bots.length >= ROOM_CONFIG.MAX_PLAYERS) {
    send(ws, SERVER_MSG.ERROR, { message: `Room is full (max ${ROOM_CONFIG.MAX_PLAYERS} players).` });
    return;
  }
  const seatTaken = id =>
    room.seats.some(s => s.seatId === id) || room.bots.some(b => b.seatId === id);
  const validRequested =
    Number.isInteger(requestedSeatId) &&
    requestedSeatId >= 1 &&
    requestedSeatId <= ROOM_CONFIG.MAX_PLAYERS &&
    !seatTaken(requestedSeatId);
  const seatId = validRequested ? requestedSeatId : getNextOpenSeatId(room);
  if (!seatId) return;
  const personality = AI_PERSONALITIES.includes(requestedPersonality)
    ? requestedPersonality
    : AI_PERSONALITIES[room.bots.length % AI_PERSONALITIES.length];
  room.bots.push({ seatId, name: `Bot ${seatId}`, personality });
  room.bots.sort((a, b) => a.seatId - b.seatId);
  room.fillWithBots = room.bots.length > 0;
  broadcastLobby(room);
}

export function removeBotFromRoom(ws, targetSeatId = null) {
  const room = rooms.get(ws?.data?.roomCode);
  if (!room) return;
  if (room.isQuickPlay && !room.match) return;
  if (ws.data.seatId !== room.hostSeatId) {
    send(ws, SERVER_MSG.ERROR, { message: 'Only the host can remove bots.' });
    return;
  }
  if (room.match && !room.match.state.matchOver) {
    send(ws, SERVER_MSG.ERROR, { message: 'Cannot change bots while match is running.' });
    return;
  }
  if (room.bots.length === 0) return;
  if (typeof targetSeatId === 'number') {
    room.bots = room.bots.filter(b => b.seatId !== targetSeatId);
  } else {
    room.bots.pop();
  }
  room.fillWithBots = room.bots.length > 0;
  broadcastLobby(room);
}

export function kickPlayerFromRoom(ws, targetSeatId) {
  const room = rooms.get(ws?.data?.roomCode);
  if (!room || ws.data.seatId !== room.hostSeatId) return;
  if (room.isQuickPlay && !room.match) return;
  if (room.match && !room.match.state.matchOver) return;
  if (targetSeatId === room.hostSeatId) return;
  const targetSeat = room.seats.find(s => s.seatId === targetSeatId);
  if (!targetSeat) return;

  room.seats = room.seats.filter(s => s.seatId !== targetSeatId);
  if (targetSeat.ws) {
    targetSeat.ws.data = { roomCode: null, seatId: null, playerToken: null };
    send(targetSeat.ws, SERVER_MSG.ROOM_CLOSED, { reason: 'You were removed from the room by the host.' });
  }
  broadcastLobby(room);
}

export function startRoomMatch(ws) {
  const room = rooms.get(ws?.data?.roomCode);
  if (!room) return;
  if (room.isQuickPlay && !room.match) return;
  if (ws.data.seatId !== room.hostSeatId) {
    send(ws, SERVER_MSG.ERROR, { message: 'Only the host can start the match.' });
    return;
  }

  const totalPlayers = room.seats.length + room.bots.length;
  if (totalPlayers < ROOM_CONFIG.MIN_TOTAL_PLAYERS_TO_START) {
    send(ws, SERVER_MSG.ERROR, {
      message: 'Need at least 2 players (invite a friend or add a bot).'
    });
    return;
  }
  if (totalPlayers > ROOM_CONFIG.MAX_PLAYERS) {
    send(ws, SERVER_MSG.ERROR, {
      message: `Too many players (max ${ROOM_CONFIG.MAX_PLAYERS}).`
    });
    return;
  }

  launchMatch(room);
}

export function handlePlayerInput(ws, msg) {
  const room = rooms.get(ws?.data?.roomCode);
  if (!room || !room.match) return;
  room.match.handleInput(ws.data.seatId, msg);
}

export function broadcastSocial(ws, fxKind, data) {
  const room = rooms.get(ws?.data?.roomCode);
  if (!room) return;
  broadcastRoom(room, SERVER_MSG.FX_EVENT, {
    fx: fxKind,
    playerId: ws.data.seatId,
    ...data
  });
}

export function leaveRoom(ws, silent = false) {
  const code = ws?.data?.roomCode;
  const leavingId = ws?.data?.seatId;
  if (!code) return;
  const room = rooms.get(code);
  ws.data = { roomCode: null, seatId: null, playerToken: null };
  if (!room) return;
  room.seats = room.seats.filter(s => s.ws !== ws);
  if (!silent) send(ws, SERVER_MSG.ROOM_CLOSED, { reason: 'Left room.' });

  if (room.seats.length === 0) {
    clearQuickPlayTimers(room);
    if (room.match) room.match.cancel();
    rooms.delete(code);
    return;
  }

  // Transfer host if needed
  if (!room.seats.some(s => s.seatId === room.hostSeatId)) {
    room.hostSeatId = room.seats[0].seatId;
  }

  // If a match is running and a human intentionally left, convert them to an AI bot and resolve active prompts
  if (room.match && leavingId) {
    const player = room.match.getPlayer(leavingId);
    if (player) {
      player.isHuman = false;
      player.personality = 'cautious';
      player.connected = false;
    }
    room.match.handlePlayerLeft(leavingId);
  }

  broadcastLobby(room);
}

export function handleDisconnect(ws) {
  const code = ws?.data?.roomCode;
  const seatId = ws?.data?.seatId;
  if (!code) return;

  const room = rooms.get(code);
  if (!room) return;

  const seat = room.seats.find(s => s.seatId === seatId && s.ws === ws);
  if (!seat) return;

  seat.ws = null;
  seat.connected = false;

  if (room.match && !room.match.state.matchOver) {
    const p = room.match.getPlayer(seatId);
    if (p) p.connected = false;
    broadcastLobby(room);
    room.match.syncAllSeats();

    // Clean up room if nobody is connected for 2 minutes
    setTimeout(() => {
      const current = rooms.get(code);
      if (current && current.seats.every(s => !s.connected)) {
        if (current.match) current.match.cancel();
        rooms.delete(code);
      }
    }, 120000);
  } else {
    // In lobby before match starts: remove disconnected player after brief grace period
    const graceMs = room.isQuickPlay ? 1500 : 15000;
    setTimeout(() => {
      const current = rooms.get(code);
      if (!current) return;
      const target = current.seats.find(s => s.seatId === seatId);
      if (target && !target.connected && (!current.match || current.match.state.matchOver)) {
        current.seats = current.seats.filter(s => s.seatId !== seatId);
        if (current.seats.length === 0) {
          clearQuickPlayTimers(current);
          rooms.delete(code);
          return;
        }
        if (!current.seats.some(s => s.seatId === current.hostSeatId)) {
          current.hostSeatId = current.seats[0].seatId;
        }
        broadcastLobby(current);
      }
    }, graceMs);
  }
}

export function clearAllRooms() {
  for (const room of rooms.values()) {
    clearQuickPlayTimers(room);
    if (room.match) room.match.cancel();
  }
  rooms.clear();
}

export function getRoomStats() {
  return {
    rooms: rooms.size,
    connectedPlayers: Array.from(rooms.values()).reduce(
      (sum, r) => sum + r.seats.filter(s => s.connected).length,
      0
    )
  };
}
