/**
 * Zero-dependency Bun HTTP + WebSocket server for Coup Multiplayer.
 * Serves the static frontend, exposes /health for Coolify, and upgrades /ws for rooms.
 */

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CLIENT_MSG, SERVER_MSG } from '../src/network/protocol.js';
import {
  registerClient,
  sendRoomList,
  getPublicRoomList,
  createRoom,
  quickPlay,
  joinRoom,
  getSessionStatus,
  reconnectToRoom,
  changeSeatInRoom,
  updatePlayerProfile,
  setRoomOptions,
  addBotToRoom,
  removeBotFromRoom,
  kickPlayerFromRoom,
  startRoomMatch,
  leaveRoom,
  handleDisconnect,
  handlePlayerInput,
  broadcastSocial,
  getRoomStats,
  clearAllRooms
} from './roomManager.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');
const PORT = Number(process.env.PORT) || 3000;

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon'
};

function sendJson(ws, type, payload = {}) {
  try {
    ws.send(JSON.stringify({ type, ...payload }));
  } catch (_) {
    // Ignore closed socket
  }
}

async function serveStaticFile(pathname) {
  const cleanPath = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
  const resolved = path.resolve(ROOT_DIR, cleanPath);

  // Prevent directory traversal outside project root
  if (!resolved.startsWith(ROOT_DIR + path.sep) && resolved !== ROOT_DIR) {
    return new Response('Forbidden', { status: 403 });
  }

  // Never expose server source or test files to HTTP clients
  const rel = path.relative(ROOT_DIR, resolved).replace(/\\/g, '/');
  if (rel.startsWith('server/') || rel.startsWith('tests/') || rel === 'Dockerfile') {
    return new Response('Not Found', { status: 404 });
  }

  const file = Bun.file(resolved);
  if (!(await file.exists())) {
    return new Response('Not Found', { status: 404 });
  }

  const ext = path.extname(resolved).toLowerCase();
  const noCacheExts = new Set(['.html', '.js', '.css']);
  return new Response(file, {
    headers: {
      'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
      'Cache-Control': noCacheExts.has(ext) ? 'no-cache' : 'public, max-age=300',
      'X-Content-Type-Options': 'nosniff'
    }
  });
}

export function createCoupServer(port = PORT, options = {}) {
  const hostname = options.hostname || process.env.HOST || '0.0.0.0';

  return Bun.serve({
    port,
    hostname,
    async fetch(req, server) {
      let url;
      try {
        url = new URL(req.url);
      } catch {
        return new Response('Bad Request', { status: 400 });
      }

      if (url.pathname === '/health') {
        return Response.json({ ok: true, runtime: 'bun', ...getRoomStats() });
      }

      if (url.pathname === '/rooms') {
        return Response.json(
          { ok: true, rooms: getPublicRoomList() },
          { headers: { 'Cache-Control': 'no-store' } }
        );
      }

      if (url.pathname === '/session') {
        const roomCode = url.searchParams.get('roomCode') || '';
        const token = url.searchParams.get('token') || '';
        return Response.json(
          getSessionStatus(roomCode, token),
          { headers: { 'Cache-Control': 'no-store' } }
        );
      }

      if (url.pathname === '/ws') {
        const upgraded = server.upgrade(req, {
          data: { roomCode: null, seatId: null, playerToken: null }
        });
        if (upgraded) return undefined;
        return new Response('WebSocket upgrade failed', { status: 400 });
      }

      return serveStaticFile(url.pathname);
    },
    error(err) {
      console.error('Server request error:', err);
      return Response.json({ ok: false, error: 'Internal Server Error' }, { status: 500 });
    },
    websocket: {
      idleTimeout: 120,
      open(ws) {
        ws.data = { roomCode: null, seatId: null, playerToken: null };
        registerClient(ws);
      },
      message(ws, raw) {
        let msg;
        try {
          msg = JSON.parse(typeof raw === 'string' ? raw : new TextDecoder().decode(raw));
        } catch {
          sendJson(ws, SERVER_MSG.ERROR, { message: 'Invalid message format.' });
          return;
        }
        if (!msg || typeof msg !== 'object') {
          sendJson(ws, SERVER_MSG.ERROR, { message: 'Invalid message payload.' });
          return;
        }

        try {
          switch (msg.type) {
            case CLIENT_MSG.PING:
              sendJson(ws, SERVER_MSG.PONG);
              break;
            case CLIENT_MSG.LIST_ROOMS:
              sendRoomList(ws);
              break;
            case CLIENT_MSG.CREATE_ROOM:
              createRoom(ws, msg.playerName, {
                delayScale: options.matchDelayScale,
                reconnectGraceMs: options.reconnectGraceMs,
                lobbyGraceMs: options.lobbyGraceMs,
                isPrivate: Boolean(msg.isPrivate),
                avatarId: msg.avatarId
              });
              break;
            case CLIENT_MSG.QUICK_PLAY:
              quickPlay(ws, msg.playerName, {
                delayScale: options.matchDelayScale,
                reconnectGraceMs: options.reconnectGraceMs,
                lobbyGraceMs: options.lobbyGraceMs,
                avatarId: msg.avatarId
              });
              break;
            case CLIENT_MSG.JOIN_ROOM:
              joinRoom(ws, msg.roomCode, msg.playerName, msg.playerToken, msg.avatarId);
              break;
            case CLIENT_MSG.RECONNECT:
              reconnectToRoom(ws, msg.roomCode, msg.playerToken);
              break;
            case CLIENT_MSG.CHANGE_SEAT:
              changeSeatInRoom(ws, msg.seatId);
              break;
            case CLIENT_MSG.UPDATE_PROFILE:
              updatePlayerProfile(ws, msg);
              break;
            case CLIENT_MSG.SET_ROOM_OPTIONS:
              setRoomOptions(ws, msg);
              break;
            case CLIENT_MSG.ADD_BOT:
              addBotToRoom(ws, msg.personality, msg.seatId);
              break;
            case CLIENT_MSG.REMOVE_BOT:
              removeBotFromRoom(ws, msg.seatId);
              break;
            case CLIENT_MSG.KICK_PLAYER:
              kickPlayerFromRoom(ws, msg.seatId);
              break;
            case CLIENT_MSG.START_MATCH:
              startRoomMatch(ws);
              break;
            case CLIENT_MSG.LEAVE_ROOM:
              leaveRoom(ws);
              break;
            case CLIENT_MSG.SEND_EMOTE:
              broadcastSocial(ws, 'EMOTE', { emote: String(msg.emote || '😎').slice(0, 8) });
              break;
            case CLIENT_MSG.SEND_CHAT:
              broadcastSocial(ws, 'CHAT', { msg: String(msg.msg || '').slice(0, 32) });
              break;
            case CLIENT_MSG.TURN_ACTION:
            case CLIENT_MSG.REACTION:
            case CLIENT_MSG.SACRIFICE_CHOICE:
            case CLIENT_MSG.EXCHANGE_CHOICE:
              handlePlayerInput(ws, msg);
              break;
            default:
              sendJson(ws, SERVER_MSG.ERROR, { message: `Unknown message type: ${msg.type}` });
          }
        } catch (err) {
          console.error('WebSocket message handler error:', err);
          sendJson(ws, SERVER_MSG.ERROR, { message: 'Server error processing request.' });
        }
      },
      close(ws) {
        handleDisconnect(ws);
      }
    }
  });
}

if (import.meta.main) {
  const server = createCoupServer(PORT);
  console.log(`Coup Bun Multiplayer Server listening on http://${server.hostname}:${server.port}`);

  const shutdown = signal => {
    console.log(`Received ${signal}, shutting down cleanly...`);
    clearAllRooms();
    server.stop(true);
    process.exit(0);
  };
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}
