/**
 * Multiplayer Room Lobby Controller:
 * - When inside a room pre-match, renders the room lobby directly on the game board (invite card +
 *   seat configurator where the Host can add/remove AI bots, kick guests, and start the match).
 * - Keeps #lobby-overlay modal strictly as a compact in-match Room Info & Leave sheet;
 *   if no room is joined yet, delegates back to the unified Main Menu.
 */

import { settings } from '../config/settings.js';
import { uiFlow, escapeHTML } from '../state/gameState.js';
import { sfx } from '../audio/soundEngine.js';
import { mpClient } from '../network/multiplayerClient.js';
import { setActionBanner } from './banner.js';
import { getPlayerAvatarSVG, getCardBackDiamondSVG } from './svgAssets.js';
import { renderRoleCardBackHTML } from './cardTemplates.js';

export function openLobbyModal(roomCodePrefill = '') {
  if (mpClient.roomCode && mpClient.lobby && !mpClient.lobby.inMatch) {
    mpClient.openBoardLobby();
    return;
  }
  if (!mpClient.roomCode || !mpClient.lobby) {
    if (uiFlow.onOpenMenu) uiFlow.onOpenMenu(roomCodePrefill);
    return;
  }
  renderLobbyModal();
  document.getElementById('lobby-overlay').classList.add('active');
}

export function closeLobbyModal() {
  document.getElementById('lobby-overlay').classList.remove('active');
}

function getInviteUrl(roomCode) {
  return `${window.location.origin}/?room=${encodeURIComponent(roomCode)}`;
}

async function copyTextWithFeedback(btnEl, textToCopy, fallbackText) {
  const original = btnEl.textContent;
  try {
    await navigator.clipboard.writeText(textToCopy);
    btnEl.textContent = 'Copied ✓';
  } catch {
    btnEl.textContent = fallbackText;
  }
  setTimeout(() => {
    if (document.body.contains(btnEl)) btnEl.textContent = original;
  }, 1600);
}

export function hideBoardLobbyCenter() {
  const centerHub = document.getElementById('center-hub');
  if (centerHub) centerHub.style.display = '';
  const centerCard = document.getElementById('lobby-center-card');
  if (centerCard) {
    centerCard.classList.add('hidden');
    centerCard.innerHTML = '';
  }
}

/**
 * Render the Multiplayer Room Lobby directly onto the game board & player seats.
 */
export function renderBoardLobby() {
  const lobby = mpClient.lobby;
  if (!lobby || !mpClient.roomCode || lobby.inMatch || !mpClient.showingBoardLobby) {
    return;
  }

  const isHost = lobby.hostSeatId === mpClient.mySeatId;
  const isPrivate = Boolean(lobby.isPrivate);
  const maxPlayers = lobby.maxPlayers || 5;
  const minPlayers = lobby.minPlayers || 2;
  const bots = lobby.bots || [];
  const totalPlayers = lobby.players.length + bots.length;
  const canStart = isHost && totalPlayers >= minPlayers && totalPlayers <= maxPlayers;
  const canAddBot = isHost && totalPlayers < maxPlayers;

  const modeLabelEl = document.getElementById('match-mode-label');
  if (modeLabelEl) modeLabelEl.textContent = `${isPrivate ? '🔒 ' : ''}Room ${lobby.roomCode}`;
  const turnPillEl = document.getElementById('turn-pill-text');
  if (turnPillEl) turnPillEl.textContent = `• ${totalPlayers}/${maxPlayers}P`;

  // Hide center deck cards & coin pile while room hasn't started
  const centerHub = document.getElementById('center-hub');
  if (centerHub) centerHub.style.display = 'none';
  const centerCard = document.getElementById('lobby-center-card');

  if (centerCard) {
    centerCard.classList.remove('hidden');
    const privacyControl = isHost
      ? `<button id="btn-center-privacy" type="button" role="switch" aria-checked="${isPrivate}"
           class="privacy-switch ${isPrivate ? 'is-private' : 'is-public'}"
           title="${isPrivate ? 'Private: join by code only. Tap to make Public' : 'Public: shown in Open Rooms. Tap to make Private'}">
           <span>${isPrivate ? '🔒 Private' : '🌐 Public'}</span>
           <span class="privacy-switch-track"><span class="privacy-switch-thumb"></span></span>
         </button>`
      : `<div class="lobby-privacy-pill ${isPrivate ? 'is-private' : 'is-public'}">
           <span>${isPrivate ? '🔒 Private' : '🌐 Public'}</span>
         </div>`;

    centerCard.innerHTML = `
      <div class="lobby-center-label">Room Code</div>
      <div class="lobby-center-code">${escapeHTML(lobby.roomCode)}</div>
      ${privacyControl}
      <div class="lobby-center-actions">
        <button id="btn-center-copy-code" class="lobby-copy-btn lobby-copy-code">📋 Copy Code</button>
        <button id="btn-center-copy-link" class="lobby-copy-btn lobby-copy-link">🔗 Copy Invite</button>
      </div>
    `;
    const privacyBtn = document.getElementById('btn-center-privacy');
    if (privacyBtn) {
      privacyBtn.onclick = () => {
        sfx.play('click');
        mpClient.setRoomPrivacy(!isPrivate);
      };
    }
    document.getElementById('btn-center-copy-code').onclick = e => {
      sfx.play('click');
      copyTextWithFeedback(e.currentTarget, lobby.roomCode, lobby.roomCode);
    };
    document.getElementById('btn-center-copy-link').onclick = e => {
      sfx.play('click');
      copyTextWithFeedback(e.currentTarget, getInviteUrl(lobby.roomCode), lobby.roomCode);
    };
  }

  if (mpClient.errorMsg) {
    setActionBanner({
      icon: '⚠️',
      phase: `ROOM ${lobby.roomCode}`,
      main: mpClient.errorMsg,
      sub: '',
      tone: 'challenge'
    });
  } else if (isHost) {
    const modePrefix = isPrivate ? 'Private • ' : 'Public • ';
    setActionBanner({
      icon: isPrivate ? '🔒' : '🌐',
      phase: `ROOM ${lobby.roomCode}`,
      main: `${totalPlayers}/${maxPlayers} Players`,
      sub: totalPlayers < minPlayers ? `${modePrefix}Need 2+` : `${modePrefix}Ready`,
      tone: 'block'
    });
  } else {
    const hostPlayer = lobby.players.find(p => p.isHost);
    const hostName = hostPlayer ? hostPlayer.name : 'Host';
    setActionBanner({
      icon: isPrivate ? '🔒' : '🌐',
      phase: `ROOM ${lobby.roomCode}`,
      main: `${totalPlayers}/${maxPlayers} Players`,
      sub: isPrivate ? `Private • Host: ${hostName}` : `Waiting for ${hostName}`,
      tone: 'block'
    });
  }

  // Render local player at bottom HUD (slot 1)
  const mySeatId = mpClient.mySeatId || 1;
  const me = lobby.players.find(p => p.seatId === mySeatId);
  const profileEl = document.getElementById('seat-1-profile');
  if (profileEl) {
    profileEl.className = 'human-profile-col';
    profileEl.innerHTML = `
      <div class="avatar-wrap human-avatar-wrap" id="avatar-wrap-${mySeatId}">
        <div class="seat-badge">${mySeatId}</div>
        <div class="avatar-frame">${getPlayerAvatarSVG(me?.avatarId || settings.avatarId)}</div>
        ${isHost ? '<span class="turn-tag">HOST</span>' : '<span class="turn-tag">YOU</span>'}
      </div>
      <div class="seat-name-row mt-1">
        <span class="online-dot"></span>
        <span class="seat-name">${escapeHTML(me ? me.name : settings.playerName)}</span>
      </div>
      <div class="lobby-seat-tag lobby-tag-ready">Ready</div>
    `;
  }
  const cardsEl = document.getElementById('seat-1-cards');
  if (cardsEl) {
    cardsEl.innerHTML = `${renderRoleCardBackHTML()}${renderRoleCardBackHTML()}`;
  }

  // Map the remaining 4 seats clockwise into #seat-2, #seat-3, #seat-4, #seat-5
  for (let offset = 1; offset <= 4; offset++) {
    const slot = offset + 1;
    const seatId = ((mySeatId - 1 + offset) % maxPlayers) + 1;
    const seatEl = document.getElementById(`seat-${slot}`);
    if (!seatEl) continue;

    seatEl.style.display = '';
    seatEl.onclick = null;

    const human = lobby.players.find(p => p.seatId === seatId);
    if (human) {
      const dotStyle = human.connected ? '' : 'background:#f59e0b;box-shadow:0 0 5px #f59e0b;';
      seatEl.className = 'ai-seat';
      seatEl.innerHTML = `
        <div class="seat-name-row">
          <span class="online-dot" style="${dotStyle}"></span>
          <span class="seat-name">${escapeHTML(human.name)}</span>
        </div>
        <div class="avatar-wrap" id="avatar-wrap-${seatId}">
          <div class="seat-badge">${seatId}</div>
          <div class="avatar-frame">${getPlayerAvatarSVG(human.avatarId || seatId)}</div>
          ${human.isHost ? '<span class="turn-tag">HOST</span>' : ''}
        </div>
        <div class="ai-cards-row">
          <div class="mini-card"><div class="mini-card-back">${getCardBackDiamondSVG(10, 14, 2.2)}</div></div>
          <div class="mini-card"><div class="mini-card-back">${getCardBackDiamondSVG(10, 14, 2.2)}</div></div>
        </div>
        <div class="lobby-seat-tag ${human.connected ? 'lobby-tag-ready' : 'lobby-tag-wait'}">
          ${human.connected ? 'Ready' : 'Offline'}
        </div>
        ${isHost && !human.isHost ? `<button class="lobby-kick-btn" data-board-kick="${seatId}">✕ Kick</button>` : ''}
      `;
      const kickBtn = seatEl.querySelector(`[data-board-kick="${seatId}"]`);
      if (kickBtn) {
        kickBtn.onclick = e => {
          e.stopPropagation();
          sfx.play('click');
          mpClient.kickPlayer(seatId);
        };
      }
      continue;
    }

    const bot = bots.find(b => b.seatId === seatId);
    if (bot) {
      seatEl.className = `ai-seat ${isHost ? 'seat-lobby-clickable' : ''}`;
      seatEl.innerHTML = `
        <div class="seat-name-row">
          <span class="online-dot"></span>
          <span class="seat-name">🤖 ${escapeHTML(bot.name)}</span>
        </div>
        <div class="avatar-wrap" id="avatar-wrap-${seatId}">
          <div class="seat-badge">${seatId}</div>
          <div class="avatar-frame">${getPlayerAvatarSVG(bot.avatarId || seatId)}</div>
        </div>
        <div class="ai-cards-row">
          <div class="mini-card"><div class="mini-card-back">${getCardBackDiamondSVG(10, 14, 2.2)}</div></div>
          <div class="mini-card"><div class="mini-card-back">${getCardBackDiamondSVG(10, 14, 2.2)}</div></div>
        </div>
        <div class="lobby-seat-tag ${isHost ? 'lobby-tag-remove' : 'lobby-tag-ready'}">
          ${isHost ? '✕ Remove' : escapeHTML(bot.personality)}
        </div>
      `;
      if (isHost) {
        seatEl.onclick = () => {
          sfx.play('click');
          mpClient.removeBot(seatId);
        };
      }
      continue;
    }

    // Open / Empty seat: Guests tap to sit; Host can tap + Bot or Sit to move seat
    seatEl.className = 'ai-seat seat-lobby-empty seat-lobby-clickable';
    seatEl.innerHTML = `
      <div class="seat-name-row">
        <span class="seat-name text-slate-400">Seat ${seatId}</span>
      </div>
      <div class="avatar-wrap seat-lobby-empty-avatar">
        <div class="seat-badge">${seatId}</div>
        <span class="seat-lobby-plus">${canAddBot ? '+' : '🪑'}</span>
      </div>
      ${isHost ? `
        <div class="lobby-seat-actions">
          ${canAddBot ? `<button class="lobby-seat-tag lobby-tag-add" data-add-bot="${seatId}">+ Bot</button>` : ''}
          <button class="lobby-seat-tag lobby-tag-sit" data-sit-seat="${seatId}">🪑 Sit</button>
        </div>
      ` : `
        <div class="lobby-seat-tag lobby-tag-sit">🪑 Sit</div>
      `}
    `;
    if (isHost) {
      if (canAddBot) {
        seatEl.onclick = () => {
          sfx.play('click');
          mpClient.addBot(null, seatId);
        };
      }
      const addBotBtn = seatEl.querySelector(`[data-add-bot="${seatId}"]`);
      if (addBotBtn) {
        addBotBtn.onclick = e => {
          e.stopPropagation();
          sfx.play('click');
          mpClient.addBot(null, seatId);
        };
      }
      const sitBtn = seatEl.querySelector(`[data-sit-seat="${seatId}"]`);
      if (sitBtn) {
        sitBtn.onclick = e => {
          e.stopPropagation();
          sfx.play('click');
          mpClient.changeSeat(seatId);
        };
      }
    } else {
      seatEl.onclick = () => {
        sfx.play('click');
        mpClient.changeSeat(seatId);
      };
    }
  }

  // Bottom Tray Controls
  const tray = document.getElementById('bottom-tray');
  if (tray) {
    const hintText = isHost
      ? 'Tap + for Bot, or Sit to move to an empty seat'
      : 'Tap any empty seat to move';

    tray.innerHTML = `
      <div class="reaction-bar-wrap">
        <div class="dock-hint-strip ${mpClient.errorMsg ? 'text-rose-300' : 'text-amber-200'}">
          ${escapeHTML(mpClient.errorMsg || hintText)}
        </div>
        <div class="reaction-btn-grid">
          <button id="btn-board-leave" class="react-btn react-challenge">
            <span class="react-btn-row"><span>🚪</span><span>Leave Room</span></span>
          </button>
          ${isHost ? `
            <button id="btn-board-start" class="react-btn react-pass ${!canStart ? 'opacity-45' : ''}" ${!canStart ? 'disabled' : ''}>
              <span class="react-btn-row"><span>▶</span><span>${canStart ? `Start (${totalPlayers}P)` : 'Need 2+'}</span></span>
            </button>
          ` : ''}
        </div>
      </div>
    `;

    document.getElementById('btn-board-leave').onclick = () => {
      sfx.play('click');
      mpClient.leaveRoom();
    };
    const startBtn = document.getElementById('btn-board-start');
    if (startBtn) {
      startBtn.onclick = () => {
        sfx.play('click');
        mpClient.startMatch();
      };
    }
  }
}

export function renderLobbyModal() {
  const panel = document.getElementById('lobby-panel');
  if (!panel) return;

  const lobby = mpClient.lobby;
  if (!lobby || !mpClient.roomCode) {
    closeLobbyModal();
    return;
  }

  const errorBanner = mpClient.errorMsg
    ? `<div class="bg-rose-950/70 border border-rose-500/70 text-rose-200 text-[11px] font-bold px-2.5 py-1.5 rounded-xl">${escapeHTML(mpClient.errorMsg)}</div>`
    : '';
  const bots = lobby.bots || [];
  const totalPlayers = lobby.players.length + bots.length;
  const maxPlayers = lobby.maxPlayers || 5;
  const isPrivate = Boolean(lobby.isPrivate);

  panel.innerHTML = `
    <div class="flex items-center justify-between mb-3">
      <h2 class="font-display text-lg font-bold text-amber-300">Room ${escapeHTML(lobby.roomCode)}</h2>
      <button id="close-lobby" class="w-7 h-7 rounded-full bg-slate-700/80 text-slate-200 font-bold text-xs hover:bg-slate-600">✕</button>
    </div>
    <div class="space-y-3 text-xs">
      ${errorBanner}
      <div class="bg-slate-900/80 p-2.5 rounded-xl border border-amber-500/35 flex items-center justify-between gap-2">
        <div>
          <div class="text-[10px] font-extrabold text-slate-400 uppercase tracking-wider">${isPrivate ? '🔒 Private' : '🌐 Public'} • In Progress (${totalPlayers}/${maxPlayers})</div>
          <div class="font-display text-xl font-bold text-amber-300 tracking-widest">${escapeHTML(lobby.roomCode)}</div>
        </div>
        <button id="btn-copy-invite" class="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-amber-400/40 text-amber-200 font-bold text-[11px]">
          Copy Invite
        </button>
      </div>
      <div class="grid grid-cols-2 gap-2.5">
        <button id="btn-leave-room" class="react-btn react-challenge h-9 text-xs">Leave Room</button>
        <button id="btn-hide-lobby" class="react-btn react-block h-9 text-xs">Back to Table</button>
      </div>
    </div>
  `;

  document.getElementById('close-lobby').onclick = () => { sfx.play('click'); closeLobbyModal(); };
  document.getElementById('btn-hide-lobby').onclick = () => { sfx.play('click'); closeLobbyModal(); };
  document.getElementById('btn-copy-invite').onclick = e => {
    sfx.play('click');
    copyTextWithFeedback(e.currentTarget, getInviteUrl(lobby.roomCode), lobby.roomCode);
  };
  document.getElementById('btn-leave-room').onclick = () => {
    sfx.play('click');
    mpClient.leaveRoom();
    closeLobbyModal();
  };
}

export function bindLobbyUI({ onSwitchToSolo }) {
  uiFlow.onOpenLobby = openLobbyModal;
  mpClient.onLobbyChange = renderLobbyModal;
  mpClient.onBoardLobbyRender = renderBoardLobby;
  mpClient.onSwitchToSolo = onSwitchToSolo;

  document.getElementById('btn-lobby').onclick = () => {
    sfx.play('click');
    if (mpClient.showingBoardLobby && mpClient.roomCode) {
      copyTextWithFeedback(document.getElementById('match-mode-label'), getInviteUrl(mpClient.roomCode), mpClient.roomCode);
      return;
    }
    openLobbyModal();
  };

  document.getElementById('lobby-overlay').addEventListener('click', e => {
    if (e.target.id === 'lobby-overlay') {
      sfx.play('click');
      closeLobbyModal();
    }
  });
}
