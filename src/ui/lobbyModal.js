/**
 * Multiplayer Room Lobby Controller:
 * - When inside a room pre-match, renders the room lobby DIRECTLY on the game board (no popup!)
 *   where the Host can tap empty seats to add AI Bots or tap Bot seats to remove them.
 * - Keeps #lobby-overlay modal only for Create/Join from Solo table or in-match room info.
 */

import { settings } from '../config/settings.js';
import { state, uiFlow, escapeHTML } from '../state/gameState.js';
import { sfx } from '../audio/soundEngine.js';
import { mpClient } from '../network/multiplayerClient.js';
import { setActionBanner } from './banner.js';
import { getPlayerAvatarSVG, getCardBackDiamondSVG } from './svgAssets.js';
import { renderRoleCardBackHTML } from './cardTemplates.js';

let prefilledCode = '';
let quickPlayIntervalId = null;

function stopQuickPlayTick() {
  if (quickPlayIntervalId) {
    clearInterval(quickPlayIntervalId);
    quickPlayIntervalId = null;
  }
}

function getQuickPlayTimeLeft() {
  const totalMs = mpClient.quickPlayTotalMs || 10000;
  const msLeft = Math.max(0, (mpClient.quickPlayTargetAt || 0) - Date.now());
  const secLeft = Math.ceil(msLeft / 1000);
  const pct = Math.max(0, Math.min(100, (msLeft / totalMs) * 100));
  return { msLeft, secLeft, pct };
}

function updateQuickPlayCountdownDOM(lobby) {
  const { secLeft, pct } = getQuickPlayTimeLeft();
  const secEl = document.getElementById('quickplay-countdown-sec');
  if (secEl) secEl.textContent = `${secLeft}s`;
  const fillEl = document.getElementById('quickplay-bar-fill');
  if (fillEl) fillEl.style.width = `${pct}%`;

  const humanCount = lobby?.players?.length || 1;
  const subText = humanCount >= 2
    ? `Starting in ${secLeft}s (waiting for more players)...`
    : `Random bots will join if none found in ${secLeft}s`;
  const bannerSubEl = document.getElementById('banner-sub');
  if (bannerSubEl) bannerSubEl.textContent = subText;

  const trayHintEl = document.getElementById('quickplay-tray-hint');
  if (trayHintEl) {
    trayHintEl.textContent = humanCount >= 2
      ? `Match starts in ${secLeft}s with joined players`
      : `Searching for players (${secLeft}s) — bots fill automatically if none`;
  }
}

export function openLobbyModal(roomCodePrefill = '') {
  if (roomCodePrefill) prefilledCode = roomCodePrefill.toUpperCase();
  if (mpClient.roomCode && mpClient.lobby && !mpClient.lobby.inMatch) {
    mpClient.openBoardLobby();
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
  stopQuickPlayTick();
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
  if (!lobby || !mpClient.roomCode) {
    stopQuickPlayTick();
    return;
  }

  const isQuickPlay = Boolean(lobby.quickPlayActive);
  const isHost = !isQuickPlay && lobby.hostSeatId === mpClient.mySeatId;
  const maxPlayers = lobby.maxPlayers || 5;
  const minPlayers = lobby.minPlayers || 2;
  const bots = lobby.bots || [];
  const totalPlayers = lobby.players.length + bots.length;
  const canStart = isHost && totalPlayers >= minPlayers && totalPlayers <= maxPlayers;
  const canAddBot = isHost && totalPlayers < maxPlayers;

  const modeLabelEl = document.getElementById('match-mode-label');
  if (modeLabelEl) modeLabelEl.textContent = isQuickPlay ? 'Quick Play' : `Room ${lobby.roomCode}`;
  const turnPillEl = document.getElementById('turn-pill-text');
  if (turnPillEl) turnPillEl.textContent = `• ${totalPlayers}/${maxPlayers}P`;

  // Hide center deck cards & coin pile while room hasn't started
  const centerHub = document.getElementById('center-hub');
  if (centerHub) centerHub.style.display = 'none';
  const centerCard = document.getElementById('lobby-center-card');
  const { secLeft, pct } = getQuickPlayTimeLeft();

  if (centerCard) {
    centerCard.classList.remove('hidden');
    if (isQuickPlay) {
      if (bots.length > 0) {
        centerCard.innerHTML = `
          <div class="lobby-center-label text-emerald-300">Bots Joined!</div>
          <div class="quickplay-countdown-num text-emerald-300">${bots.length} Bot${bots.length > 1 ? 's' : ''}</div>
          <div class="quickplay-bar-track"><div class="quickplay-bar-fill quickplay-bar-done" style="width:100%"></div></div>
          <div class="quickplay-status-text text-emerald-200">Starting ${totalPlayers}P match...</div>
        `;
      } else {
        const statusMsg = lobby.players.length >= 2
          ? `${lobby.players.length}/${maxPlayers} players matched`
          : 'Waiting for players...';
        centerCard.innerHTML = `
          <div class="lobby-center-label text-sky-300">Quick Play</div>
          <div class="quickplay-countdown-num" id="quickplay-countdown-sec">${secLeft}s</div>
          <div class="quickplay-bar-track"><div id="quickplay-bar-fill" class="quickplay-bar-fill" style="width:${pct}%"></div></div>
          <div class="quickplay-status-text" id="quickplay-status-text">${escapeHTML(statusMsg)}</div>
        `;
      }
    } else {
      centerCard.innerHTML = `
        <div class="lobby-center-label">Room Code</div>
        <div class="lobby-center-code">${escapeHTML(lobby.roomCode)}</div>
        <div class="lobby-center-actions">
          <button id="btn-center-copy-code" class="lobby-copy-btn lobby-copy-code">📋 Copy Code</button>
          <button id="btn-center-copy-link" class="lobby-copy-btn lobby-copy-link">🔗 Copy Invite</button>
        </div>
      `;
      document.getElementById('btn-center-copy-code').onclick = e => {
        sfx.play('click');
        copyTextWithFeedback(e.currentTarget, lobby.roomCode, lobby.roomCode);
      };
      document.getElementById('btn-center-copy-link').onclick = e => {
        sfx.play('click');
        copyTextWithFeedback(e.currentTarget, getInviteUrl(lobby.roomCode), lobby.roomCode);
      };
    }
  }

  if (mpClient.errorMsg) {
    setActionBanner({
      icon: '⚠️',
      phase: isQuickPlay ? 'QUICK PLAY' : `ROOM ${lobby.roomCode}`,
      main: mpClient.errorMsg,
      sub: isQuickPlay ? 'Try again or cancel matchmaking' : 'Tap empty + seat to add Bot or share code',
      tone: 'challenge'
    });
  } else if (isQuickPlay) {
    if (bots.length > 0) {
      setActionBanner({
        icon: '🤖',
        phase: 'QUICK PLAY',
        main: `No other players — ${bots.length} AI Bot${bots.length > 1 ? 's' : ''} joined!`,
        sub: 'Dealing cards shortly...',
        tone: 'income'
      });
    } else if (lobby.players.length >= 2) {
      setActionBanner({
        icon: '⚡',
        phase: 'QUICK PLAY',
        main: `${lobby.players.length}/${maxPlayers} Players Matched!`,
        sub: `Starting in ${secLeft}s (waiting for more players)...`,
        tone: 'block'
      });
    } else {
      setActionBanner({
        icon: '⚡',
        phase: 'QUICK PLAY',
        main: `Searching for Players (${lobby.players.length}/${maxPlayers})...`,
        sub: `Random bots will join if none found in ${secLeft}s`,
        tone: 'block'
      });
    }
  } else if (isHost) {
    setActionBanner({
      icon: '🌐',
      phase: `ROOM ${lobby.roomCode}`,
      main: `${totalPlayers}/${maxPlayers} Players • ${totalPlayers < minPlayers ? 'Need 2+ to start' : 'Ready!'}`,
      sub: canAddBot ? 'Tap any + seat on board to add AI Bot' : 'Table full (5/5) — ready to start!',
      tone: 'block'
    });
  } else {
    const hostPlayer = lobby.players.find(p => p.isHost);
    setActionBanner({
      icon: '🌐',
      phase: `ROOM ${lobby.roomCode}`,
      main: `${totalPlayers}/${maxPlayers} Players in Lobby`,
      sub: `Waiting for ${hostPlayer ? hostPlayer.name : 'Host'} to start...`,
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
        <div class="avatar-frame">${getPlayerAvatarSVG(mySeatId)}</div>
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
          <div class="avatar-frame">${getPlayerAvatarSVG(seatId)}</div>
          ${!isQuickPlay && human.isHost ? '<span class="turn-tag">HOST</span>' : ''}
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
          <div class="avatar-frame">${getPlayerAvatarSVG(seatId)}</div>
        </div>
        <div class="ai-cards-row">
          <div class="mini-card"><div class="mini-card-back">${getCardBackDiamondSVG(10, 14, 2.2)}</div></div>
          <div class="mini-card"><div class="mini-card-back">${getCardBackDiamondSVG(10, 14, 2.2)}</div></div>
        </div>
        <div class="lobby-seat-tag ${isHost ? 'lobby-tag-remove' : 'lobby-tag-ready'}">
          ${isHost ? '✕ Remove Bot' : isQuickPlay ? 'Bot Joined' : escapeHTML(bot.personality)}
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

    // Open / Empty seat: Host taps directly on the seat to add an AI bot in custom rooms; waiting indicator in Quick Play
    seatEl.className = `ai-seat seat-lobby-empty ${canAddBot ? 'seat-lobby-clickable' : ''}`;
    seatEl.innerHTML = `
      <div class="seat-name-row">
        <span class="seat-name text-slate-400">Seat ${seatId}</span>
      </div>
      <div class="avatar-wrap seat-lobby-empty-avatar">
        <div class="seat-badge">${seatId}</div>
        <span class="seat-lobby-plus">${canAddBot ? '+' : isQuickPlay ? '⏳' : '•'}</span>
      </div>
      <div class="lobby-seat-tag ${canAddBot ? 'lobby-tag-add' : 'lobby-tag-wait'}">
        ${canAddBot ? '+ Add Bot' : isQuickPlay ? 'Searching...' : 'Open Seat'}
      </div>
    `;
    if (canAddBot) {
      seatEl.onclick = () => {
        sfx.play('click');
        mpClient.addBot(null, seatId);
      };
    }
  }

  // Bottom Tray Controls
  const tray = document.getElementById('bottom-tray');
  if (tray) {
    if (isQuickPlay) {
      const trayHint = bots.length > 0
        ? `Added ${bots.length} random AI bot${bots.length > 1 ? 's' : ''} — starting match...`
        : lobby.players.length >= 2
          ? `Match starts in ${secLeft}s with joined players`
          : `Searching for players (${secLeft}s) — bots fill automatically if none`;

      tray.innerHTML = `
        <div class="reaction-bar-wrap">
          <div id="quickplay-tray-hint" class="dock-hint-strip ${mpClient.errorMsg ? 'text-rose-300' : 'text-sky-200'}">
            ${escapeHTML(mpClient.errorMsg || trayHint)}
          </div>
          <div class="reaction-btn-grid">
            <button id="btn-board-leave" class="react-btn react-challenge">
              <span class="react-btn-row"><span>✕</span><span>Cancel Quick Play</span></span>
              <span class="react-btn-sub">Back to menu</span>
            </button>
          </div>
        </div>
      `;
    } else {
      const hintText = isHost
        ? `Tap empty + seats on the board to add AI Bot (${totalPlayers}/${maxPlayers} players)`
        : `Waiting for host to start match (${totalPlayers}/${maxPlayers} players)`;

      tray.innerHTML = `
        <div class="reaction-bar-wrap">
          <div class="dock-hint-strip ${mpClient.errorMsg ? 'text-rose-300' : 'text-amber-200'}">
            ${escapeHTML(mpClient.errorMsg || hintText)}
          </div>
          <div class="reaction-btn-grid">
            <button id="btn-board-leave" class="react-btn react-challenge">
              <span class="react-btn-row"><span>🚪</span><span>Leave Room</span></span>
              <span class="react-btn-sub">Back to menu</span>
            </button>
            ${isHost ? `
              <button id="btn-board-start" class="react-btn react-pass ${!canStart ? 'opacity-45' : ''}" ${!canStart ? 'disabled' : ''}>
                <span class="react-btn-row"><span>▶</span><span>${canStart ? `Start Match (${totalPlayers}P)` : 'Need 2+ Players'}</span></span>
                <span class="react-btn-sub">${canStart ? 'Deal cards & begin' : 'Add Bot or friend'}</span>
              </button>
            ` : ''}
          </div>
        </div>
      `;
    }

    document.getElementById('btn-board-leave').onclick = () => {
      sfx.play('click');
      stopQuickPlayTick();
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

  // Keep live countdown synchronized while Quick Play queue is ticking
  stopQuickPlayTick();
  if (isQuickPlay && bots.length === 0) {
    quickPlayIntervalId = setInterval(() => {
      if (!mpClient.showingBoardLobby || !mpClient.lobby?.quickPlayActive) {
        stopQuickPlayTick();
        return;
      }
      updateQuickPlayCountdownDOM(mpClient.lobby);
    }, 150);
  }
}

export function renderLobbyModal() {
  const panel = document.getElementById('lobby-panel');
  if (!panel) return;

  const lobby = mpClient.lobby;
  const errorBanner = mpClient.errorMsg
    ? `<div class="bg-rose-950/70 border border-rose-500/70 text-rose-200 text-[11px] font-bold px-2.5 py-1.5 rounded-xl">${escapeHTML(mpClient.errorMsg)}</div>`
    : '';

  // Compact in-match room info view (only shown if player taps Room pill mid-match)
  if (lobby && mpClient.roomCode) {
    const bots = lobby.bots || [];
    const totalPlayers = lobby.players.length + bots.length;
    const maxPlayers = lobby.maxPlayers || 5;

    panel.innerHTML = `
      <div class="flex items-center justify-between mb-3">
        <h2 class="font-display text-lg font-bold text-amber-300">Room ${escapeHTML(lobby.roomCode)}</h2>
        <button id="close-lobby" class="w-7 h-7 rounded-full bg-slate-700/80 text-slate-200 font-bold text-xs hover:bg-slate-600">✕</button>
      </div>
      <div class="space-y-3 text-xs">
        ${errorBanner}
        <div class="bg-slate-900/80 p-2.5 rounded-xl border border-amber-500/35 flex items-center justify-between gap-2">
          <div>
            <div class="text-[10px] font-extrabold text-slate-400 uppercase tracking-wider">Match In Progress (${totalPlayers}/${maxPlayers})</div>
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
    return;
  }

  // Not in a room yet: Create or Join view (opens board lobby automatically once joined)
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
        Create New Room (2–5 Players)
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
        ${state.mode === 'solo' ? 'Currently in Solo mode.' : 'Ready to join.'}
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
