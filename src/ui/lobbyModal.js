/**
 * Multiplayer Room Lobby Modal — Create a room, join via code/link, toggle AI bot fill, and start match.
 */

import { settings } from '../config/settings.js';
import { state, uiFlow, escapeHTML } from '../state/gameState.js';
import { sfx } from '../audio/soundEngine.js';
import { mpClient } from '../network/multiplayerClient.js';

let prefilledCode = '';

export function openLobbyModal(roomCodePrefill = '') {
  if (roomCodePrefill) prefilledCode = roomCodePrefill.toUpperCase();
  renderLobbyModal();
  document.getElementById('lobby-overlay').classList.add('active');
}

export function closeLobbyModal() {
  document.getElementById('lobby-overlay').classList.remove('active');
}

export function renderLobbyModal() {
  const panel = document.getElementById('lobby-panel');
  if (!panel) return;

  const lobby = mpClient.lobby;
  const errorBanner = mpClient.errorMsg
    ? `<div class="bg-rose-950/70 border border-rose-500/70 text-rose-200 text-[11px] font-bold px-2.5 py-1.5 rounded-xl">${escapeHTML(mpClient.errorMsg)}</div>`
    : '';

  if (lobby && mpClient.roomCode) {
    const isHost = lobby.hostSeatId === mpClient.mySeatId;
    const maxPlayers = lobby.maxPlayers || 5;
    const minPlayers = lobby.minPlayers || 2;
    const bots = lobby.bots || [];
    const totalPlayers = lobby.players.length + bots.length;
    const canStart = isHost && totalPlayers >= minPlayers && totalPlayers <= maxPlayers && !lobby.inMatch;
    const canAddBot = isHost && !lobby.inMatch && totalPlayers < maxPlayers;
    const inviteUrl = `${window.location.origin}/?room=${encodeURIComponent(lobby.roomCode)}`;

    panel.innerHTML = `
      <div class="flex items-center justify-between mb-2.5">
        <div class="flex items-center gap-2">
          <h2 class="font-display text-lg font-bold text-amber-300">Room ${escapeHTML(lobby.roomCode)}</h2>
          <span class="px-2 py-0.5 rounded-full text-[10px] font-extrabold ${totalPlayers >= minPlayers ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40' : 'bg-amber-500/20 text-amber-300 border border-amber-500/40'}">
            ${totalPlayers}/${maxPlayers} Players
          </span>
        </div>
        <button id="close-lobby" class="w-7 h-7 rounded-full bg-slate-700/80 text-slate-200 font-bold text-xs hover:bg-slate-600">✕</button>
      </div>

      <div class="space-y-2.5 text-xs">
        ${errorBanner}

        <div class="bg-slate-900/80 p-2.5 rounded-xl border border-amber-500/35 flex items-center justify-between gap-2">
          <div>
            <div class="text-[10px] font-extrabold text-slate-400 uppercase tracking-wider">Room Code • Min ${minPlayers} / Max ${maxPlayers}</div>
            <div class="font-display text-xl font-bold text-amber-300 tracking-widest">${escapeHTML(lobby.roomCode)}</div>
          </div>
          <button id="btn-copy-invite" class="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-amber-400/40 text-amber-200 font-bold text-[11px]">
            Copy Invite Link
          </button>
        </div>

        <div class="bg-slate-900/65 p-2.5 rounded-xl border border-slate-700/70 space-y-1.5">
          <div class="flex justify-between text-[10px] font-extrabold text-slate-400 uppercase tracking-wider mb-1">
            <span>Table Seats (${lobby.players.length} Human${lobby.players.length > 1 ? 's' : ''} + ${bots.length} Bot${bots.length !== 1 ? 's' : ''})</span>
            <span>${lobby.inMatch ? 'In Match' : 'Lobby'}</span>
          </div>
          ${Array.from({ length: maxPlayers }, (_, idx) => idx + 1).map(seatId => {
            const p = lobby.players.find(pl => pl.seatId === seatId);
            if (p) {
              return `
                <div class="flex items-center justify-between bg-slate-800/85 px-2.5 py-1.5 rounded-lg">
                  <div class="flex items-center gap-2 min-w-0">
                    <span class="w-5 h-5 rounded-full bg-amber-400 text-slate-950 font-display font-bold text-[10px] flex items-center justify-center shrink-0">${seatId}</span>
                    <span class="font-bold text-white truncate">${escapeHTML(p.name)}</span>
                    ${p.seatId === mpClient.mySeatId ? '<span class="text-[9px] bg-emerald-500/20 text-emerald-300 px-1.5 py-0.5 rounded-full">You</span>' : ''}
                    ${p.isHost ? '<span class="text-[9px] bg-amber-500/20 text-amber-300 px-1.5 py-0.5 rounded-full">Host</span>' : ''}
                  </div>
                  <div class="flex items-center gap-1.5 shrink-0">
                    <span class="text-[10px] font-bold ${p.connected ? 'text-emerald-400' : 'text-amber-400'}">${p.connected ? 'Ready' : 'Offline'}</span>
                    ${isHost && !p.isHost && !lobby.inMatch ? `<button class="px-1.5 py-0.5 rounded bg-rose-900/70 hover:bg-rose-700 text-rose-200 text-[9.5px] font-bold" data-kick-seat="${seatId}">Kick</button>` : ''}
                  </div>
                </div>`;
            }
            const bot = bots.find(b => b.seatId === seatId);
            if (bot) {
              return `
                <div class="flex items-center justify-between bg-slate-800/55 px-2.5 py-1.5 rounded-lg border border-emerald-500/30">
                  <div class="flex items-center gap-2 min-w-0">
                    <span class="w-5 h-5 rounded-full bg-emerald-500 text-slate-950 font-display font-bold text-[10px] flex items-center justify-center shrink-0">${seatId}</span>
                    <span class="font-bold text-emerald-200 truncate">🤖 ${escapeHTML(bot.name)}</span>
                    <span class="text-[9px] bg-slate-700 text-slate-300 px-1.5 py-0.5 rounded-full capitalize">${escapeHTML(bot.personality)}</span>
                  </div>
                  ${isHost && !lobby.inMatch
                    ? `<button class="px-2 py-0.5 rounded bg-rose-900/70 hover:bg-rose-700 text-rose-200 text-[10px] font-bold" data-remove-bot="${seatId}">Remove</button>`
                    : '<span class="text-[10px] text-emerald-400 font-bold">AI Bot</span>'}
                </div>`;
            }
            return `
              <div class="flex items-center justify-between bg-slate-900/40 px-2.5 py-1.5 rounded-lg border border-dashed border-slate-700/70">
                <div class="flex items-center gap-2">
                  <span class="w-5 h-5 rounded-full bg-slate-700 text-slate-300 font-display font-bold text-[10px] flex items-center justify-center">${seatId}</span>
                  <span class="font-bold text-slate-400">Open Seat</span>
                </div>
                ${canAddBot
                  ? `<button class="px-2 py-0.5 rounded bg-emerald-600/80 hover:bg-emerald-500 text-white text-[10px] font-bold" data-add-bot-btn>+ Add Bot</button>`
                  : '<span class="text-[10px] text-slate-500">Waiting...</span>'}
              </div>`;
          }).join('')}
        </div>

        ${isHost && !lobby.inMatch ? `
          <div class="grid grid-cols-3 gap-1.5">
            <button id="btn-add-bot" class="py-1.5 rounded-lg font-bold text-[10.5px] bg-emerald-600/90 hover:bg-emerald-500 text-white disabled:opacity-40" ${!canAddBot ? 'disabled' : ''}>
              + Add Bot
            </button>
            <button id="btn-fill-bots" class="py-1.5 rounded-lg font-bold text-[10.5px] bg-slate-700 hover:bg-slate-600 text-amber-200 disabled:opacity-40" ${!canAddBot ? 'disabled' : ''}>
              Fill to ${maxPlayers}
            </button>
            <button id="btn-clear-bots" class="py-1.5 rounded-lg font-bold text-[10.5px] bg-slate-800 hover:bg-slate-700 text-rose-200 disabled:opacity-40" ${bots.length === 0 ? 'disabled' : ''}>
              Clear Bots
            </button>
          </div>
        ` : `
          <div class="text-center text-[11px] font-bold text-slate-300 py-1">
            ${lobby.inMatch ? 'Match currently in progress...' : 'Waiting for host to start the match...'}
          </div>
        `}

        <div class="grid grid-cols-2 gap-2.5 pt-1">
          <button id="btn-leave-room" class="react-btn react-challenge h-9 text-xs">Leave Room</button>
          ${isHost && !lobby.inMatch
            ? `<button id="btn-start-online" class="react-btn react-pass h-9 text-xs ${!canStart ? 'opacity-50' : ''}" ${!canStart ? 'disabled' : ''}>
                ${totalPlayers < minPlayers ? `Need ${minPlayers}+ Players` : `Start (${totalPlayers}P)`}
               </button>`
            : `<button id="btn-hide-lobby" class="react-btn react-block h-9 text-xs">${lobby.inMatch ? 'Back to Table' : 'Close'}</button>`}
        </div>
      </div>
    `;

    document.getElementById('close-lobby').onclick = () => {
      sfx.play('click');
      closeLobbyModal();
    };
    document.getElementById('btn-copy-invite').onclick = async () => {
      sfx.play('click');
      try {
        await navigator.clipboard.writeText(inviteUrl);
        document.getElementById('btn-copy-invite').textContent = 'Copied ✓';
      } catch {
        document.getElementById('btn-copy-invite').textContent = lobby.roomCode;
      }
    };
    document.getElementById('btn-leave-room').onclick = () => {
      sfx.play('click');
      mpClient.leaveRoom();
      closeLobbyModal();
    };

    panel.querySelectorAll('[data-add-bot-btn]').forEach(btn => {
      btn.onclick = () => {
        sfx.play('click');
        mpClient.addBot();
      };
    });
    panel.querySelectorAll('[data-remove-bot]').forEach(btn => {
      btn.onclick = () => {
        sfx.play('click');
        mpClient.removeBot(Number(btn.getAttribute('data-remove-bot')));
      };
    });
    panel.querySelectorAll('[data-kick-seat]').forEach(btn => {
      btn.onclick = () => {
        sfx.play('click');
        mpClient.kickPlayer(Number(btn.getAttribute('data-kick-seat')));
      };
    });

    const addBotBtn = document.getElementById('btn-add-bot');
    if (addBotBtn) addBotBtn.onclick = () => { sfx.play('click'); mpClient.addBot(); };

    const fillBotsBtn = document.getElementById('btn-fill-bots');
    if (fillBotsBtn) fillBotsBtn.onclick = () => { sfx.play('click'); mpClient.setFillWithBots(true); };

    const clearBotsBtn = document.getElementById('btn-clear-bots');
    if (clearBotsBtn) clearBotsBtn.onclick = () => { sfx.play('click'); mpClient.setFillWithBots(false); };

    const startBtn = document.getElementById('btn-start-online');
    if (startBtn) {
      startBtn.onclick = () => {
        sfx.play('click');
        mpClient.startMatch();
      };
    }
    const hideBtn = document.getElementById('btn-hide-lobby');
    if (hideBtn) {
      hideBtn.onclick = () => {
        sfx.play('click');
        closeLobbyModal();
      };
    }
    return;
  }

  // Not in a room yet: Create or Join view
  const savedSession = mpClient.getSession();
  panel.innerHTML = `
    <div class="flex items-center justify-between mb-3">
      <h2 class="font-display text-lg font-bold text-amber-300">Online Multiplayer</h2>
      <button id="close-lobby" class="w-7 h-7 rounded-full bg-slate-700/80 text-slate-200 font-bold text-xs hover:bg-slate-600">✕</button>
    </div>

    <div class="space-y-3 text-xs">
      ${errorBanner}

      <div>
        <label class="block text-[10px] font-extrabold text-slate-300 mb-1 uppercase tracking-wider">Your Display Name</label>
        <input id="lobby-player-name" type="text" maxlength="14" value="${escapeHTML(settings.playerName)}"
          class="w-full px-3 py-1.5 rounded-xl bg-slate-900 border border-slate-600 text-white font-bold focus:outline-none focus:border-amber-400" />
      </div>

      <button id="btn-create-room" class="react-btn react-pass w-full h-10 text-xs">
        Create New Room
      </button>

      <div class="bg-slate-900/65 p-3 rounded-xl border border-slate-700/60 space-y-2">
        <label class="block text-[10px] font-extrabold text-slate-300 uppercase tracking-wider">Join Existing Room</label>
        <div class="flex gap-2">
          <input id="lobby-room-code" type="text" maxlength="6" placeholder="CODE" value="${escapeHTML(prefilledCode)}"
            class="flex-1 px-3 py-1.5 rounded-xl bg-slate-950 border border-slate-600 text-amber-300 font-display font-bold tracking-widest uppercase focus:outline-none focus:border-amber-400" />
          <button id="btn-join-room" class="react-btn react-block px-4 h-9 text-xs shrink-0">Join</button>
        </div>
      </div>

      ${savedSession?.roomCode ? `
        <button id="btn-reconnect-room" class="w-full py-2 rounded-xl bg-slate-800 hover:bg-slate-700 border border-amber-400/40 text-amber-200 font-bold text-[11px]">
          Reconnect to Room ${escapeHTML(savedSession.roomCode)}
        </button>
      ` : ''}

      <div class="text-center text-[10.5px] text-slate-400 pt-1">
        ${state.mode === 'solo' ? 'Currently playing Solo vs AI.' : 'In Online Mode.'}
      </div>
    </div>
  `;

  document.getElementById('close-lobby').onclick = () => {
    sfx.play('click');
    closeLobbyModal();
  };

  const getPlayerName = () => {
    const val = document.getElementById('lobby-player-name').value.trim();
    if (val) settings.playerName = val;
    return settings.playerName;
  };

  document.getElementById('btn-create-room').onclick = async () => {
    sfx.play('click');
    try {
      await mpClient.createRoom(getPlayerName());
    } catch (_) {}
  };

  document.getElementById('btn-join-room').onclick = async () => {
    sfx.play('click');
    const code = document.getElementById('lobby-room-code').value.trim().toUpperCase();
    if (!code) {
      mpClient.errorMsg = 'Enter a room code first.';
      renderLobbyModal();
      return;
    }
    try {
      await mpClient.joinRoom(code, getPlayerName());
    } catch (_) {}
  };

  const reconnectBtn = document.getElementById('btn-reconnect-room');
  if (reconnectBtn) {
    reconnectBtn.onclick = async () => {
      sfx.play('click');
      try {
        await mpClient.reconnectSavedSession();
      } catch (_) {}
    };
  }
}

export function bindLobbyUI({ onSwitchToSolo }) {
  uiFlow.onOpenLobby = openLobbyModal;
  mpClient.onLobbyChange = renderLobbyModal;
  mpClient.onSwitchToSolo = onSwitchToSolo;

  document.getElementById('btn-lobby').onclick = () => {
    sfx.play('click');
    openLobbyModal();
  };

  document.getElementById('lobby-overlay').addEventListener('click', e => {
    if (e.target.id === 'lobby-overlay') {
      sfx.play('click');
      closeLobbyModal();
    }
  });
}
