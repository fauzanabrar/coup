/**
 * Main Menu Landing Screen — Open Room List, Quick Play, Create Room, and Join with Code Popup.
 */

import { settings } from '../config/settings.js';
import { state, uiFlow, escapeHTML } from '../state/gameState.js';
import { sfx } from '../audio/soundEngine.js';
import { mpClient } from '../network/multiplayerClient.js';
import { getPlayerAvatarSVG } from './svgAssets.js';

let prefilledJoinCode = '';

function syncMenuPlayerName() {
  const input = document.getElementById('menu-player-name');
  if (!input) return settings.playerName;
  const val = input.value.trim();
  if (val) settings.playerName = val;
  return settings.playerName;
}

function openCurrentRoomFromMenu() {
  closeMainMenu();
  if (mpClient.lobby && !mpClient.lobby.inMatch) mpClient.openBoardLobby();
  else if (uiFlow.onOpenLobby) uiFlow.onOpenLobby();
}

function dismissJoinCodeModal() {
  mpClient.errorMsg = '';
  closeJoinCodeModal();
  renderMainMenu();
}

async function runMenuNetworkAction(actionFn, onError = renderMainMenu) {
  try {
    await actionFn();
  } catch (_) {
    onError();
  }
}

export function closeJoinCodeModal() {
  document.getElementById('join-code-overlay')?.classList.remove('active');
}

export function renderJoinCodeModal() {
  const panel = document.getElementById('join-code-panel');
  if (!panel) return;

  const errorBanner = mpClient.errorMsg
    ? `<div class="bg-rose-950/75 border border-rose-500/70 text-rose-200 text-[11px] font-bold px-2.5 py-1.5 rounded-xl">${escapeHTML(mpClient.errorMsg)}</div>`
    : '';

  panel.innerHTML = `
    <div class="flex items-center justify-between mb-3">
      <h2 class="font-display text-base font-bold text-amber-300">🔑 Join with Code</h2>
      <button id="close-join-code" class="w-7 h-7 rounded-full bg-slate-700/80 text-slate-200 font-bold text-xs hover:bg-slate-600">✕</button>
    </div>

    <div class="space-y-3 text-xs">
      ${errorBanner}
      <div>
        <label for="popup-room-code" class="block text-[10px] font-extrabold text-slate-300 mb-1 uppercase tracking-wider">Room Code</label>
        <input id="popup-room-code" type="text" maxlength="6" placeholder="ENTER CODE" value="${escapeHTML(prefilledJoinCode)}"
          class="w-full h-10 px-3 rounded-xl bg-slate-950 border border-slate-600 text-amber-300 font-display font-bold text-sm text-center tracking-[0.25em] uppercase focus:outline-none focus:border-amber-400" />
      </div>

      <div class="grid grid-cols-2 gap-2">
        <button id="btn-popup-join-cancel" class="react-btn react-challenge h-9 text-xs">Cancel</button>
        <button id="btn-popup-join-submit" class="react-btn react-pass h-9 text-xs">Join</button>
      </div>
    </div>
  `;

  const codeInput = document.getElementById('popup-room-code');
  if (codeInput) {
    codeInput.oninput = (event) => {
      prefilledJoinCode = event.target.value.trim().toUpperCase();
    };
    codeInput.onkeydown = (event) => {
      if (event.key === 'Enter') submitJoinCode();
      else if (event.key === 'Escape') {
        sfx.play('click');
        dismissJoinCodeModal();
      }
    };
    setTimeout(() => {
      codeInput.focus();
      codeInput.select();
    }, 20);
  }

  const submitJoinCode = async () => {
    sfx.play('click');
    const name = syncMenuPlayerName();
    const code = (document.getElementById('popup-room-code')?.value || '').trim().toUpperCase();
    prefilledJoinCode = code;
    if (!code) {
      mpClient.errorMsg = 'Enter a room code to join.';
      renderJoinCodeModal();
      return;
    }
    if (mpClient.roomCode && code === mpClient.roomCode) {
      mpClient.errorMsg = 'You are already in this room.';
      renderJoinCodeModal();
      return;
    }
    mpClient.errorMsg = '';
    await runMenuNetworkAction(() => mpClient.joinRoom(code, name), renderJoinCodeModal);
  };

  document.getElementById('close-join-code').onclick = () => {
    sfx.play('click');
    dismissJoinCodeModal();
  };
  document.getElementById('btn-popup-join-cancel').onclick = () => {
    sfx.play('click');
    dismissJoinCodeModal();
  };
  document.getElementById('btn-popup-join-submit').onclick = submitJoinCode;
}

export function openJoinCodeModal() {
  mpClient.errorMsg = '';
  if (mpClient.roomCode && prefilledJoinCode === mpClient.roomCode) {
    prefilledJoinCode = '';
  }
  renderJoinCodeModal();
  document.getElementById('join-code-overlay')?.classList.add('active');
}

export function renderMainMenuRoomList() {
  const listEl = document.getElementById('menu-room-list');
  const countEl = document.getElementById('menu-room-count');
  if (!listEl) return;

  const rooms = Array.isArray(mpClient.roomList) ? mpClient.roomList : [];
  const activeRoomCode = mpClient.roomCode;

  if (countEl) {
    countEl.textContent = String(rooms.length);
  }

  if (!mpClient.roomListLoaded && rooms.length === 0) {
    listEl.innerHTML = `
      <div class="text-center py-4 px-2 text-[11px] font-bold text-slate-400">
        Loading open rooms...
      </div>
    `;
    return;
  }

  if (rooms.length === 0) {
    listEl.innerHTML = `
      <div class="text-center py-3.5 px-2 rounded-lg bg-slate-950/60 border border-slate-800 text-[11px]">
        <div class="font-extrabold text-slate-300">No open rooms yet</div>
        <div class="text-[10px] text-slate-400 mt-0.5">Tap Quick Play to create one as host</div>
      </div>
    `;
    return;
  }

  listEl.innerHTML = rooms.map(room => {
    const isCurrent = Boolean(activeRoomCode && room.roomCode === activeRoomCode);
    const botBadge = room.botCount > 0
      ? `<span class="text-[10px] font-extrabold text-sky-300">+${room.botCount} 🤖</span>`
      : '';
    const actionBtn = isCurrent
      ? `<button class="px-2.5 py-1 rounded-lg bg-sky-500/25 hover:bg-sky-500/35 border border-sky-400/60 text-sky-200 font-display font-bold text-[11px] shrink-0" data-open-current-room="${escapeHTML(room.roomCode)}">Open</button>`
      : room.isFull
        ? `<button class="px-2.5 py-1 rounded-lg bg-slate-800 border border-slate-700 text-slate-500 font-display font-bold text-[11px] shrink-0 cursor-not-allowed" disabled>Full</button>`
        : `<button class="px-2.5 py-1 rounded-lg bg-emerald-500/20 hover:bg-emerald-500/35 border border-emerald-400/65 text-emerald-200 font-display font-bold text-[11px] shrink-0" data-join-room="${escapeHTML(room.roomCode)}">Join</button>`;

    return `
      <div class="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-slate-950/75 border ${isCurrent ? 'border-sky-400/55' : 'border-slate-700/70'}">
        <div class="min-w-0">
          <div class="flex items-center gap-1.5">
            <span class="font-display text-xs font-bold tracking-wider text-amber-300">${escapeHTML(room.roomCode)}</span>
            <span class="text-[10px] font-extrabold text-slate-300 truncate">${escapeHTML(room.hostName)}</span>
          </div>
          <div class="flex items-center gap-1.5 text-[10px] font-bold text-slate-400">
            <span>👥 ${room.playerCount}/${room.maxPlayers}</span>
            ${botBadge}
          </div>
        </div>
        ${actionBtn}
      </div>
    `;
  }).join('');

  listEl.querySelectorAll('[data-join-room]').forEach(btn => {
    btn.onclick = async () => {
      sfx.play('click');
      const code = btn.getAttribute('data-join-room');
      const name = syncMenuPlayerName();
      await runMenuNetworkAction(() => mpClient.joinRoom(code, name));
    };
  });

  listEl.querySelectorAll('[data-open-current-room]').forEach(btn => {
    btn.onclick = () => {
      sfx.play('click');
      openCurrentRoomFromMenu();
    };
  });
}

export function openMainMenu(roomCodePrefill = '') {
  if (roomCodePrefill) prefilledJoinCode = roomCodePrefill.toUpperCase();
  renderMainMenu();
  document.getElementById('main-menu-overlay').classList.add('active');
  mpClient.refreshRoomList({ silent: true });
  if (!mpClient.roomCode) {
    mpClient.checkRejoinAvailability().then(() => {
      if (document.getElementById('main-menu-overlay')?.classList.contains('active')) {
        renderMainMenu();
      }
    });
  }
  if (roomCodePrefill) {
    openJoinCodeModal();
  }
}

export function closeMainMenu() {
  closeJoinCodeModal();
  document.getElementById('main-menu-overlay').classList.remove('active');
}

export function renderMainMenu() {
  const panel = document.getElementById('main-menu-panel');
  if (!panel) return;

  const rejoin = mpClient.rejoinInfo;
  const hasActiveMatch = state.players.length > 0 && !state.matchOver;
  const activeRoomCode = mpClient.roomCode;
  const showReconnect = Boolean(rejoin?.canRejoin && rejoin.roomCode !== activeRoomCode);
  const rejoinSecsLeft = rejoin?.expiresAt
    ? Math.max(0, Math.ceil((rejoin.expiresAt - Date.now()) / 1000))
    : 0;
  const errorBanner = mpClient.errorMsg
    ? `<div class="bg-rose-950/75 border border-rose-500/70 text-rose-200 text-[11px] font-bold px-2.5 py-1.5 rounded-xl">${escapeHTML(mpClient.errorMsg)}</div>`
    : '';

  panel.className = 'modal-panel p-4 max-h-[92dvh] flex flex-col';
  panel.innerHTML = `
    <div class="relative text-center mb-2.5 shrink-0">
      ${hasActiveMatch ? `<button id="btn-menu-resume-x" class="absolute right-0 top-0 w-7 h-7 rounded-full bg-slate-700/80 text-slate-200 font-bold text-xs hover:bg-slate-600" title="Resume">✕</button>` : ''}
      <h1 class="font-display text-3xl font-extrabold tracking-wider text-amber-300 drop-shadow leading-none">
        COUP
      </h1>
    </div>

    <div class="space-y-2.5 text-xs overflow-y-auto nice-scroll pr-0.5">
      ${errorBanner}

      ${hasActiveMatch ? `
        <button id="btn-menu-resume" class="w-full py-2 rounded-xl bg-amber-400/20 hover:bg-amber-400/30 border border-amber-400/60 text-amber-200 font-display font-bold text-xs">
          ▶ Resume (${state.mode === 'online' && state.roomCode ? escapeHTML(state.roomCode) : 'Solo'})
        </button>
      ` : ''}

      ${activeRoomCode ? `
        <button id="btn-menu-open-room" class="w-full py-2 rounded-xl bg-sky-500/20 hover:bg-sky-500/30 border border-sky-400/60 text-sky-200 font-display font-bold text-xs">
          ${mpClient.lobby?.isPrivate ? '🔒' : '🌐'} Room ${escapeHTML(activeRoomCode)}
        </button>
      ` : ''}

      ${showReconnect ? `
        <div class="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-amber-500/15 border border-amber-400/60">
          <div class="min-w-0">
            <div class="font-display font-bold text-xs text-amber-200 truncate">
              ${rejoin.inMatch ? '⚡ Match in progress' : '🚪 Room waiting'} • ${escapeHTML(rejoin.roomCode)}
            </div>
            <div class="text-[10px] font-bold text-amber-100/75">
              ${rejoin.inMatch && rejoinSecsLeft > 0 ? `Return within ~${rejoinSecsLeft}s before bot takeover` : 'Return to your previous seat'}
            </div>
          </div>
          <div class="flex items-center gap-1.5 shrink-0">
            <button id="btn-menu-reconnect" class="px-2.5 py-1 rounded-lg bg-amber-400 hover:bg-amber-300 text-slate-950 font-display font-bold text-[11px]">
              🔄 Rejoin
            </button>
            <button id="btn-menu-dismiss-rejoin" class="w-6 h-6 rounded-lg bg-slate-800/80 hover:bg-slate-700 text-slate-300 font-bold text-[10px]" title="Dismiss">
              ✕
            </button>
          </div>
        </div>
      ` : ''}

      <div>
        <label class="block text-[10px] font-extrabold text-slate-300 mb-1 uppercase tracking-wider">Name</label>
        <div class="flex items-center gap-2">
          <button id="btn-menu-avatar" type="button" class="w-9 h-9 rounded-full overflow-hidden border-2 border-amber-400/80 hover:brightness-110 shrink-0 shadow" title="Choose Character Photo">
            <div id="menu-avatar-preview" class="w-full h-full">${getPlayerAvatarSVG(settings.avatarId)}</div>
          </button>
          <input id="menu-player-name" type="text" maxlength="14" value="${escapeHTML(settings.playerName)}"
            class="flex-1 min-w-0 px-3 py-1.5 rounded-xl bg-slate-900 border border-slate-600 text-white font-bold focus:outline-none focus:border-amber-400" />
        </div>
      </div>

      <div class="grid grid-cols-2 gap-2.5 max-w-[300px] mx-auto w-full">
        <button id="btn-menu-quick-play" class="react-btn react-pass menu-game-btn">
          <span class="react-btn-row"><span class="text-sm">⚡</span><span>Quick Play</span></span>
        </button>

        <button id="btn-menu-create-room" class="react-btn react-block menu-game-btn">
          <span class="react-btn-row"><span class="text-sm">🚪</span><span>Create Room</span></span>
        </button>
      </div>

      <div class="bg-slate-900/70 p-2.5 rounded-xl border border-slate-700/80 space-y-2">
        <div class="flex items-center justify-between">
          <div class="flex items-center gap-1.5">
            <span class="text-[10px] font-extrabold text-slate-300 uppercase tracking-wider">Open Rooms</span>
            <span id="menu-room-count" class="px-1.5 py-0.5 rounded-full bg-amber-400/20 border border-amber-400/45 text-amber-200 font-display font-bold text-[10px] leading-none">0</span>
          </div>
          <button id="btn-menu-refresh-rooms" class="px-2 py-0.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-600 text-slate-200 font-bold text-[10px]" title="Refresh room list">
            ↻ Refresh
          </button>
        </div>

        <div id="menu-room-list" class="max-h-[188px] overflow-y-auto nice-scroll space-y-1.5"></div>
      </div>

      <div class="flex justify-center">
        <button id="btn-menu-join-code-open" class="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg bg-slate-800/90 hover:bg-slate-700 border border-amber-400/45 text-amber-200 font-display font-bold text-[11px]">
          <span>🔑</span><span>Join with Code</span>
        </button>
      </div>

      <div class="grid grid-cols-2 gap-2 pt-0.5">
        <button id="btn-menu-rules" class="py-2 rounded-xl bg-slate-800/90 hover:bg-slate-700 border border-slate-600 text-amber-200 font-bold text-[11px]">
          ? Rules
        </button>
        <button id="btn-menu-settings" class="py-2 rounded-xl bg-slate-800/90 hover:bg-slate-700 border border-slate-600 text-slate-200 font-bold text-[11px]">
          ⚙️ Settings
        </button>
      </div>
    </div>
  `;

  renderMainMenuRoomList();

  document.getElementById('menu-player-name').oninput = () => {
    syncMenuPlayerName();
  };

  document.getElementById('btn-menu-quick-play').onclick = async () => {
    sfx.play('click');
    const name = syncMenuPlayerName();
    mpClient.errorMsg = '';
    await runMenuNetworkAction(() => mpClient.quickPlay(name));
  };

  document.getElementById('btn-menu-create-room').onclick = async () => {
    sfx.play('click');
    const name = syncMenuPlayerName();
    await runMenuNetworkAction(() => mpClient.createRoom(name));
  };

  document.getElementById('btn-menu-refresh-rooms').onclick = () => {
    sfx.play('click');
    mpClient.refreshRoomList({ silent: false });
  };

  document.getElementById('btn-menu-join-code-open').onclick = () => {
    sfx.play('click');
    syncMenuPlayerName();
    openJoinCodeModal();
  };

  const resumeBtn = document.getElementById('btn-menu-resume');
  if (resumeBtn) resumeBtn.onclick = () => { sfx.play('click'); closeMainMenu(); };
  const resumeXBtn = document.getElementById('btn-menu-resume-x');
  if (resumeXBtn) resumeXBtn.onclick = () => { sfx.play('click'); closeMainMenu(); };
  const openRoomBtn = document.getElementById('btn-menu-open-room');
  if (openRoomBtn) {
    openRoomBtn.onclick = () => {
      sfx.play('click');
      openCurrentRoomFromMenu();
    };
  }

  const reconnectBtn = document.getElementById('btn-menu-reconnect');
  if (reconnectBtn) {
    reconnectBtn.onclick = async () => {
      sfx.play('click');
      syncMenuPlayerName();
      await runMenuNetworkAction(() => mpClient.reconnectSavedSession());
    };
  }
  const dismissRejoinBtn = document.getElementById('btn-menu-dismiss-rejoin');
  if (dismissRejoinBtn) {
    dismissRejoinBtn.onclick = () => {
      sfx.play('click');
      mpClient.clearSession();
      renderMainMenu();
    };
  }

  document.getElementById('btn-menu-rules').onclick = () => {
    document.getElementById('btn-rules').click();
  };

  const openSettingsFromMenu = () => {
    syncMenuPlayerName();
    document.getElementById('btn-settings').click();
  };
  document.getElementById('btn-menu-settings').onclick = openSettingsFromMenu;
  document.getElementById('btn-menu-avatar').onclick = openSettingsFromMenu;
}

export function bindMainMenuUI() {
  uiFlow.onOpenMenu = openMainMenu;
  mpClient.onMainMenuRefresh = () => {
    renderMainMenu();
    if (document.getElementById('join-code-overlay')?.classList.contains('active')) {
      renderJoinCodeModal();
    }
  };
  mpClient.onRoomListChange = renderMainMenuRoomList;

  document.getElementById('join-code-overlay')?.addEventListener('click', (e) => {
    if (e.target.id === 'join-code-overlay') {
      sfx.play('click');
      dismissJoinCodeModal();
    }
  });
}
