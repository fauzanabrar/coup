/**
 * In-memory Room Manager for Bun Multiplayer Coup.
 * Handles room creation, Quick Play, public room listing, joining, reconnection tokens, and match lifecycle.
 */

import { ROOM_CONFIG, SERVER_MSG } from '../src/network/protocol.js';
import { sanitizeAvatarId } from '../src/config/settings.js';
import { MultiplayerMatch } from './multiplayerEngine.js';

const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const AI_PERSONALITIES = ['bluffer', 'cautious', 'analytical'];
const LOBBY_DISCONNECT_GRACE_MS = 15000;
const MATCH_RECONNECT_GRACE_MS = 30000;

const rooms = new Map(); // code -> room
const clients = new Set(); // active WebSocket clients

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

function isRoomInLobby(room) {
  return Boolean(room && (!room.match || room.match.state.matchOver));
}

function isRoomPublicLobby(room) {
  return Boolean(room && !room.isPrivate && isRoomInLobby(room) && room.seats.some(s => s.connected));
}

function ensureHostAssigned(room) {
  if (room.seats.length > 0 && !room.seats.some(s => s.seatId === room.hostSeatId)) {
    const onlineSeat = room.seats.find(s => s.connected);
    room.hostSeatId = (onlineSeat || room.seats[0]).seatId;
  }
}

function clearSeatDisconnectTimer(seat) {
  if (seat?.disconnectTimer) {
    clearTimeout(seat.disconnectTimer);
    seat.disconnectTimer = null;
  }
  if (seat) {
    seat.graceExpiresAt = null;
  }
}

function deleteRoomIfEmpty(room) {
  if (room.seats.length > 0) return false;
  if (room.match) room.match.cancel();
  rooms.delete(room.code);
  broadcastRoomList();
  return true;
}

function markMatchPlayerOut(room, seatId, logText = null) {
  if (!room?.match || room.match.state.matchOver) return;
  const player = room.match.getPlayer(seatId);
  if (player) {
    player.isHuman = false;
    player.isOut = true;
    player.connected = false;
    player.personality = player.personality === 'human'
      ? AI_PERSONALITIES[player.id % AI_PERSONALITIES.length]
      : player.personality;
    if (logText) room.match.addLog(logText, 'info');
  }
  room.match.handlePlayerLeft(seatId);
  room.match.syncAllSeats();
}

function requireRoomHost(ws, notHostMsg, notInLobbyMsg = null) {
  const room = rooms.get(ws?.data?.roomCode);
  if (!room) return null;
  if (ws.data.seatId !== room.hostSeatId) {
    send(ws, SERVER_MSG.ERROR, { message: notHostMsg });
    return null;
  }
  if (!isRoomInLobby(room)) {
    if (notInLobbyMsg) send(ws, SERVER_MSG.ERROR, { message: notInLobbyMsg });
    return null;
  }
  return room;
}

function buildLobbyPayload(room) {
  return {
    roomCode: room.code,
    hostSeatId: room.hostSeatId,
    isPrivate: Boolean(room.isPrivate),
    maxPlayers: ROOM_CONFIG.MAX_PLAYERS,
    minPlayers: ROOM_CONFIG.MIN_TOTAL_PLAYERS_TO_START,
    fillWithBots: room.bots.length > 0,
    inMatch: Boolean(room.match && !room.match.state.matchOver),
    players: room.seats.map(s => ({
      seatId: s.seatId,
      name: s.name,
      avatarId: s.avatarId || String(s.seatId),
      connected: s.connected,
      isHost: s.seatId === room.hostSeatId
    })),
    bots: room.bots.map(b => ({
      seatId: b.seatId,
      name: b.name,
      avatarId: b.avatarId || String(b.seatId),
      personality: b.personality
    }))
  };
}

export function getPublicRoomList() {
  const list = [];
  for (const room of rooms.values()) {
    if (!isRoomPublicLobby(room)) continue;

    const hostSeat = room.seats.find(s => s.seatId === room.hostSeatId) || room.seats[0];
    list.push({
      roomCode: room.code,
      hostName: hostSeat ? hostSeat.name : 'Host',
      playerCount: room.seats.length,
      botCount: room.bots.length,
      totalCount: room.seats.length + room.bots.length,
      maxPlayers: ROOM_CONFIG.MAX_PLAYERS,
      isFull: room.seats.length >= ROOM_CONFIG.MAX_PLAYERS,
      createdAt: room.createdAt || 0
    });
  }

  list.sort((a, b) => {
    if (a.isFull !== b.isFull) return a.isFull ? 1 : -1;
    return b.createdAt - a.createdAt;
  });
  return list;
}

export function sendRoomList(ws) {
  send(ws, SERVER_MSG.ROOM_LIST, { rooms: getPublicRoomList() });
}

export function broadcastRoomList() {
  if (clients.size === 0) return;
  const payload = { rooms: getPublicRoomList() };
  for (const ws of clients) {
    send(ws, SERVER_MSG.ROOM_LIST, payload);
  }
}

export function registerClient(ws) {
  clients.add(ws);
  sendRoomList(ws);
}

export function unregisterClient(ws) {
  clients.delete(ws);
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

function findJoinableRooms() {
  const joinable = [];
  for (const room of rooms.values()) {
    if (isRoomPublicLobby(room) && room.seats.length < ROOM_CONFIG.MAX_PLAYERS) {
      joinable.push(room);
    }
  }
  return joinable;
}

function getNextHumanSeatId(room) {
  const humanIds = new Set(room.seats.map(s => s.seatId));
  const botIds = new Set(room.bots.map(b => b.seatId));
  for (let id = 1; id <= ROOM_CONFIG.MAX_PLAYERS; id++) {
    if (!humanIds.has(id) && !botIds.has(id)) return id;
  }
  // If all remaining slots are occupied by bots, replace the last bot to make room for a human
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

function addHumanSeatToRoom(ws, room, seatId, playerName, avatarId = null) {
  const token = generateToken();
  const seat = {
    seatId,
    name: sanitizeName(playerName, `Player ${seatId}`),
    avatarId: sanitizeAvatarId(avatarId, String(seatId)),
    token,
    ws,
    connected: true,
    disconnectTimer: null,
    graceExpiresAt: null
  };
  room.seats.push(seat);
  room.seats.sort((a, b) => a.seatId - b.seatId);
  ws.data = { roomCode: room.code, seatId, playerToken: token };

  send(ws, SERVER_MSG.ROOM_JOINED, {
    roomCode: room.code,
    mySeatId: seatId,
    playerToken: token,
    isHost: seatId === room.hostSeatId,
    lobby: buildLobbyPayload(room)
  });
  return seat;
}

function seatNewHumanAndNotify(ws, room, playerName, avatarId = null) {
  const nextSeatId = getNextHumanSeatId(room);
  if (!nextSeatId) return false;
  room.fillWithBots = room.bots.length > 0;
  addHumanSeatToRoom(ws, room, nextSeatId, playerName, avatarId);
  broadcastLobby(room);
  broadcastRoomList();
  return true;
}

export function createRoom(ws, playerName, options = {}) {
  detachSocketFromCurrentRoom(ws);

  const code = generateRoomCode();
  const room = {
    code,
    hostSeatId: 1,
    isPrivate: Boolean(options.isPrivate),
    createdAt: Date.now(),
    delayScale: typeof options.delayScale === 'number' ? options.delayScale : 1.0,
    reconnectGraceMs: typeof options.reconnectGraceMs === 'number' ? options.reconnectGraceMs : MATCH_RECONNECT_GRACE_MS,
    lobbyGraceMs: typeof options.lobbyGraceMs === 'number' ? options.lobbyGraceMs : LOBBY_DISCONNECT_GRACE_MS,
    fillWithBots: false,
    seats: [],
    bots: [],
    match: null,
    lastMatchId: 0
  };
  rooms.set(code, room);
  addHumanSeatToRoom(ws, room, 1, playerName, options.avatarId);
  broadcastRoomList();
}

export function quickPlay(ws, playerName, options = {}) {
  const previousRoomCode = ws?.data?.roomCode || null;
  detachSocketFromCurrentRoom(ws);

  const joinable = findJoinableRooms().filter(room => room.code !== previousRoomCode);
  if (joinable.length > 0) {
    const targetRoom = joinable[Math.floor(Math.random() * joinable.length)];
    if (seatNewHumanAndNotify(ws, targetRoom, playerName, options.avatarId)) {
      return;
    }
  }

  createRoom(ws, playerName, options);
}

export function joinRoom(ws, rawCode, playerName, existingToken = null, avatarId = null) {
  const code = String(rawCode || '').trim().toUpperCase();
  const room = rooms.get(code);
  if (!room) {
    send(ws, SERVER_MSG.ERROR, { message: `Room "${code}" not found.` });
    return;
  }

  // Prevent an already-seated player from re-joining their own current room via Join with Code
  if (ws?.data?.roomCode === room.code) {
    send(ws, SERVER_MSG.ERROR, { message: 'You are already in this room.' });
    return;
  }

  // Reconnect if token matches an existing disconnected seat (do not hijack an active socket)
  if (existingToken) {
    const existingSeat = room.seats.find(s => s.token === existingToken);
    if (existingSeat) {
      if (existingSeat.connected && existingSeat.ws && existingSeat.ws !== ws) {
        send(ws, SERVER_MSG.ERROR, { message: 'You are already in this room.' });
        return;
      }
      attachReconnectedSeat(ws, room, existingSeat);
      return;
    }
  }

  if (room.match && !room.match.state.matchOver) {
    send(ws, SERVER_MSG.ERROR, { message: 'Match already in progress in this room.' });
    return;
  }

  if (room.seats.length >= ROOM_CONFIG.MAX_PLAYERS) {
    send(ws, SERVER_MSG.ERROR, { message: `Room is full (${ROOM_CONFIG.MAX_PLAYERS}/${ROOM_CONFIG.MAX_PLAYERS} players).` });
    return;
  }

  detachSocketFromCurrentRoom(ws);

  if (!seatNewHumanAndNotify(ws, room, playerName, avatarId)) {
    send(ws, SERVER_MSG.ERROR, { message: `Room is full (${ROOM_CONFIG.MAX_PLAYERS}/${ROOM_CONFIG.MAX_PLAYERS} players).` });
  }
}

function attachReconnectedSeat(ws, room, seat) {
  if (ws?.data?.roomCode && ws.data.roomCode !== room.code) {
    detachSocketFromCurrentRoom(ws);
  }
  clearSeatDisconnectTimer(seat);
  seat.ws = ws;
  seat.connected = true;
  ws.data = { roomCode: room.code, seatId: seat.seatId, playerToken: seat.token };

  if (room.match) {
    const p = room.match.getPlayer(seat.seatId);
    if (p) {
      p.connected = true;
      if (!room.match.state.matchOver) {
        room.match.addLog(`🔄 ${seat.name} reconnected.`, 'info');
      }
    }
  }

  send(ws, SERVER_MSG.ROOM_JOINED, {
    roomCode: room.code,
    mySeatId: seat.seatId,
    playerToken: seat.token,
    isHost: seat.seatId === room.hostSeatId,
    lobby: buildLobbyPayload(room)
  });
  broadcastLobby(room);
  broadcastRoomList();

  if (room.match) {
    for (const other of room.seats) {
      if (other.seatId !== seat.seatId && other.connected) {
        room.match.syncSeat(other.seatId);
      }
    }
    room.match.syncSeat(seat.seatId);
  }
}

export function getSessionStatus(rawCode, token) {
  const code = String(rawCode || '').trim().toUpperCase();
  if (!code || !token) return { valid: false, canRejoin: false };
  const room = rooms.get(code);
  if (!room) return { valid: false, canRejoin: false };
  const seat = room.seats.find(s => s.token === token);
  if (!seat) return { valid: false, canRejoin: false };
  return {
    valid: true,
    canRejoin: !seat.connected,
    connected: Boolean(seat.connected),
    inMatch: Boolean(room.match && !room.match.state.matchOver),
    roomCode: room.code,
    expiresAt: seat.graceExpiresAt || null
  };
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
    const message = room.match && !room.match.state.matchOver
      ? 'Reconnect window expired (you are marked OUT for this match).'
      : 'Session expired. Please join with a name.';
    send(ws, SERVER_MSG.ERROR, { message });
    return;
  }
  if (seat.connected && seat.ws && seat.ws !== ws) {
    send(ws, SERVER_MSG.ERROR, { message: 'You are already active in this room.' });
    return;
  }
  attachReconnectedSeat(ws, room, seat);
}

export function changeSeatInRoom(ws, rawSeatId) {
  const room = rooms.get(ws?.data?.roomCode);
  if (!room) return;
  if (room.match && !room.match.state.matchOver) {
    send(ws, SERVER_MSG.ERROR, { message: 'Cannot change seats while match is running.' });
    return;
  }

  const targetSeatId = Number(rawSeatId);
  if (!Number.isInteger(targetSeatId) || targetSeatId < 1 || targetSeatId > ROOM_CONFIG.MAX_PLAYERS) {
    send(ws, SERVER_MSG.ERROR, { message: 'Invalid seat selection.' });
    return;
  }

  const seat = room.seats.find(s => s.ws === ws && s.seatId === ws.data.seatId);
  if (!seat) return;
  if (seat.seatId === targetSeatId) return;

  if (
    room.seats.some(s => s.seatId === targetSeatId) ||
    room.bots.some(b => b.seatId === targetSeatId)
  ) {
    send(ws, SERVER_MSG.ERROR, { message: `Seat ${targetSeatId} is already occupied.` });
    return;
  }

  const oldSeatId = seat.seatId;
  const wasHost = room.hostSeatId === oldSeatId;

  seat.seatId = targetSeatId;
  ws.data.seatId = targetSeatId;
  if (wasHost) {
    room.hostSeatId = targetSeatId;
  }
  room.seats.sort((a, b) => a.seatId - b.seatId);

  const lobby = buildLobbyPayload(room);
  send(ws, SERVER_MSG.SEAT_CHANGED, {
    mySeatId: targetSeatId,
    isHost: targetSeatId === room.hostSeatId,
    lobby
  });
  broadcastLobby(room);
}

export function updatePlayerProfile(ws, msg) {
  const room = rooms.get(ws?.data?.roomCode);
  if (!room) return;
  const seat = room.seats.find(s => s.ws === ws && s.seatId === ws.data.seatId);
  if (!seat) return;

  let changed = false;
  if (typeof msg.playerName === 'string') {
    const nextName = sanitizeName(msg.playerName, seat.name);
    if (nextName !== seat.name) {
      seat.name = nextName;
      changed = true;
    }
  }
  if (msg.avatarId !== undefined) {
    const nextAvatar = sanitizeAvatarId(msg.avatarId, seat.avatarId);
    if (nextAvatar !== seat.avatarId) {
      seat.avatarId = nextAvatar;
      changed = true;
    }
  }

  if (!changed) return;

  if (room.match && !room.match.state.matchOver) {
    const player = room.match.getPlayer(seat.seatId);
    if (player) {
      player.name = seat.name;
      player.avatarId = seat.avatarId;
      room.match.syncAllSeats();
    }
  }
  broadcastLobby(room);
  broadcastRoomList();
}

function launchMatch(room) {
  if (!room || room.seats.length === 0) return;

  if (room.match) {
    room.match.cancel();
  }

  const match = new MultiplayerMatch(room, {
    sendToSeat: (seatId, type, payload) => {
      const targetSeat = room.seats.find(s => s.seatId === seatId);
      if (targetSeat?.ws) send(targetSeat.ws, type, payload);
    },
    broadcast: (type, payload) => broadcastRoom(room, type, payload),
    onMatchFinished: () => {
      broadcastLobby(room);
      broadcastRoomList();
    }
  });

  room.lastMatchId = match.state.matchId;
  room.match = match;
  broadcastLobby(room);
  broadcastRoomList();
  match.start();
}

export function setRoomOptions(ws, msg) {
  const room = requireRoomHost(ws, 'Only the host can change room settings.');
  if (!room) return;

  let changed = false;
  if (typeof msg.isPrivate === 'boolean' && room.isPrivate !== msg.isPrivate) {
    room.isPrivate = msg.isPrivate;
    changed = true;
  }
  if (typeof msg.fillWithBots === 'boolean') {
    if (msg.fillWithBots) {
      while (room.seats.length + room.bots.length < ROOM_CONFIG.MAX_PLAYERS) {
        const seatId = getNextOpenSeatId(room);
        if (!seatId) break;
        room.bots.push({
          seatId,
          name: `Bot ${seatId}`,
          avatarId: String(seatId),
          personality: AI_PERSONALITIES[room.bots.length % AI_PERSONALITIES.length]
        });
      }
      room.bots.sort((a, b) => a.seatId - b.seatId);
    } else {
      room.bots = [];
    }
    room.fillWithBots = room.bots.length > 0;
    changed = true;
  }

  if (changed) {
    broadcastLobby(room);
    broadcastRoomList();
  }
}

export function addBotToRoom(ws, requestedPersonality = null, requestedSeatId = null) {
  const room = requireRoomHost(ws, 'Only the host can add bots.', 'Cannot change bots while match is running.');
  if (!room) return;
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
  room.bots.push({ seatId, name: `Bot ${seatId}`, avatarId: String(seatId), personality });
  room.bots.sort((a, b) => a.seatId - b.seatId);
  room.fillWithBots = room.bots.length > 0;
  broadcastLobby(room);
  broadcastRoomList();
}

export function removeBotFromRoom(ws, targetSeatId = null) {
  const room = requireRoomHost(ws, 'Only the host can remove bots.', 'Cannot change bots while match is running.');
  if (!room) return;
  if (room.bots.length === 0) return;
  if (typeof targetSeatId === 'number') {
    room.bots = room.bots.filter(b => b.seatId !== targetSeatId);
  } else {
    room.bots.pop();
  }
  room.fillWithBots = room.bots.length > 0;
  broadcastLobby(room);
  broadcastRoomList();
}

export function kickPlayerFromRoom(ws, targetSeatId) {
  const room = rooms.get(ws?.data?.roomCode);
  if (!room || ws.data.seatId !== room.hostSeatId) return;
  if (room.match && !room.match.state.matchOver) return;
  if (targetSeatId === room.hostSeatId) return;
  const targetSeat = room.seats.find(s => s.seatId === targetSeatId);
  if (!targetSeat) return;

  clearSeatDisconnectTimer(targetSeat);
  room.seats = room.seats.filter(s => s.seatId !== targetSeatId);
  if (targetSeat.ws) {
    targetSeat.ws.data = { roomCode: null, seatId: null, playerToken: null };
    send(targetSeat.ws, SERVER_MSG.ROOM_CLOSED, { reason: 'You were removed from the room by the host.' });
  }
  broadcastLobby(room);
  broadcastRoomList();
}

export function startRoomMatch(ws) {
  const room = rooms.get(ws?.data?.roomCode);
  if (!room) return;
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
  const leavingSeat = room.seats.find(s => s.ws === ws);
  if (leavingSeat) clearSeatDisconnectTimer(leavingSeat);
  room.seats = room.seats.filter(s => s.ws !== ws);
  if (!silent) send(ws, SERVER_MSG.ROOM_CLOSED, { reason: 'Left room.' });

  if (deleteRoomIfEmpty(room)) return;

  ensureHostAssigned(room);

  // If a match is running and a human intentionally left, mark them OUT and convert to AI bot
  if (room.match && leavingId) {
    const label = leavingSeat ? leavingSeat.name : `Player ${leavingId}`;
    markMatchPlayerOut(room, leavingId, `🤖 ${label} left the match (OUT — AI Bot took over).`);
  }

  broadcastLobby(room);
  broadcastRoomList();
}

function evictDisconnectedSeat(code, seatId, { requireLobby = false } = {}) {
  const current = rooms.get(code);
  if (!current) return;
  const target = current.seats.find(s => s.seatId === seatId);
  if (!target || target.connected) return;
  if (requireLobby && current.match && !current.match.state.matchOver) return;

  target.graceExpiresAt = null;
  current.seats = current.seats.filter(s => s.seatId !== seatId);
  if (deleteRoomIfEmpty(current)) return;

  ensureHostAssigned(current);
  if (current.match && !current.match.state.matchOver) {
    markMatchPlayerOut(current, seatId, `🤖 ${target.name} is OUT (AI Bot took over).`);
  }
  broadcastLobby(current);
  broadcastRoomList();
}

export function handleDisconnect(ws) {
  unregisterClient(ws);

  const code = ws?.data?.roomCode;
  const seatId = ws?.data?.seatId;
  if (!code) return;

  const room = rooms.get(code);
  if (!room) return;

  const seat = room.seats.find(s => s.seatId === seatId && s.ws === ws);
  if (!seat) return;

  clearSeatDisconnectTimer(seat);
  seat.ws = null;
  seat.connected = false;

  if (room.match && !room.match.state.matchOver) {
    const graceMs = typeof room.reconnectGraceMs === 'number' ? room.reconnectGraceMs : MATCH_RECONNECT_GRACE_MS;
    seat.graceExpiresAt = Date.now() + graceMs;

    const p = room.match.getPlayer(seatId);
    if (p) {
      p.connected = false;
      room.match.addLog(`⚠️ ${seat.name} disconnected (${Math.max(1, Math.round(graceMs / 1000))}s to rejoin).`, 'info');
      room.match.handlePlayerDisconnected(seatId);
      room.match.syncAllSeats();
    }
    broadcastLobby(room);

    seat.disconnectTimer = setTimeout(() => {
      seat.disconnectTimer = null;
      evictDisconnectedSeat(code, seatId);
    }, graceMs);
  } else {
    const lobbyGraceMs = typeof room.lobbyGraceMs === 'number' ? room.lobbyGraceMs : LOBBY_DISCONNECT_GRACE_MS;
    seat.graceExpiresAt = Date.now() + lobbyGraceMs;
    broadcastLobby(room);
    broadcastRoomList();

    seat.disconnectTimer = setTimeout(() => {
      seat.disconnectTimer = null;
      evictDisconnectedSeat(code, seatId, { requireLobby: true });
    }, lobbyGraceMs);
  }
}

export function clearAllRooms() {
  for (const room of rooms.values()) {
    for (const s of room.seats) clearSeatDisconnectTimer(s);
    if (room.match) room.match.cancel();
  }
  rooms.clear();
  broadcastRoomList();
}

export function getRoomStats() {
  return {
    rooms: rooms.size,
    openRooms: getPublicRoomList().length,
    connectedPlayers: Array.from(rooms.values()).reduce(
      (sum, r) => sum + r.seats.filter(s => s.connected).length,
      0
    )
  };
}
