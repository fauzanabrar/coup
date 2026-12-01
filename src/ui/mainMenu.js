/**
 * Main Menu Landing Screen — Quick Play, Create & Enter Room, or Join Room.
 */

import { settings } from '../config/settings.js';
import { state, uiFlow, escapeHTML } from '../state/gameState.js';
import { sfx } from '../audio/soundEngine.js';
import { mpClient } from '../network/multiplayerClient.js';

let prefilledJoinCode = '';

export function openMainMenu(roomCodePrefill = '') {
  if (roomCodePrefill) prefilledJoinCode = roomCodePrefill.toUpperCase();
  renderMainMenu();
  document.getElementById('main-menu-overlay').classList.add('active');
}

export function closeMainMenu() {
  document.getElementById('main-menu-overlay').classList.remove('active');
}

export function renderMainMenu() {
  const panel = document.getElementById('main-menu-panel');
  if (!panel) return;

  const savedSession = mpClient.getSession();
  const hasActiveMatch = state.players.length > 0 && !state.matchOver;
  const activeRoomCode = mpClient.roomCode;
  const errorBanner = mpClient.errorMsg
    ? `<div class="bg-rose-950/75 border border-rose-500/70 text-rose-200 text-[11px] font-bold px-2.5 py-1.5 rounded-xl">${escapeHTML(mpClient.errorMsg)}</div>`
    : '';

  panel.innerHTML = `
    <div class="relative text-center mb-3">
      ${hasActiveMatch ? `<button id="btn-menu-resume-x" class="absolute right-0 top-0 w-7 h-7 rounded-full bg-slate-700/80 text-slate-200 font-bold text-xs hover:bg-slate-600" title="Resume Match">✕</button>` : ''}
      <div class="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-amber-500/15 border border-amber-400/40 text-amber-200 text-[10px] font-extrabold tracking-wider uppercase mb-1">
        Tabletop Card Game • 2–5 Players
      </div>
      <h1 class="font-display text-3xl font-extrabold tracking-wider text-amber-300 drop-shadow leading-none">
        COUP
      </h1>
      <p class="text-[11px] font-bold text-slate-300 mt-1">
        Bluff, challenge, and be the last player standing
      </p>
    </div>

    <div class="space-y-3 text-xs">
      ${errorBanner}

      ${hasActiveMatch ? `
        <button id="btn-menu-resume" class="w-full py-2 rounded-xl bg-amber-400/20 hover:bg-amber-400/30 border border-amber-400/60 text-amber-200 font-display font-bold text-xs">
          ▶ Resume Current Match (${state.mode === 'online' && state.roomCode ? `Room ${escapeHTML(state.roomCode)}` : 'Solo'})
        </button>
      ` : ''}

      ${activeRoomCode ? `
        <button id="btn-menu-open-room" class="w-full py-2 rounded-xl bg-sky-500/20 hover:bg-sky-500/30 border border-sky-400/60 text-sky-200 font-display font-bold text-xs">
          ${mpClient.lobby?.quickPlayActive ? '⚡ Return to Quick Play Queue' : `🌐 Open Room ${escapeHTML(activeRoomCode)} Lobby`}
        </button>
      ` : ''}

      <div>
        <label class="block text-[10px] font-extrabold text-slate-300 mb-1 uppercase tracking-wider">Your Display Name</label>
        <input id="menu-player-name" type="text" maxlength="14" value="${escapeHTML(settings.playerName)}"
          class="w-full px-3 py-1.5 rounded-xl bg-slate-900 border border-slate-600 text-white font-bold focus:outline-none focus:border-amber-400" />
      </div>

      <div class="space-y-2">
        <button id="btn-menu-quick-play" class="react-btn react-pass w-full">
          <span class="react-btn-row"><span>⚡</span><span>Quick Play</span></span>
          <span class="react-btn-sub">Waits 10s for players • bots if none</span>
        </button>

        <button id="btn-menu-create-room" class="react-btn react-block w-full">
          <span class="react-btn-row"><span>🚪</span><span>Create &amp; Enter Room</span></span>
          <span class="react-btn-sub">Private table • invite or add bots</span>
        </button>
      </div>

      <div class="bg-slate-900/65 p-2.5 rounded-xl border border-slate-700/80 space-y-1.5">
        <label for="menu-room-code" class="block text-[10px] font-extrabold text-slate-300 uppercase tracking-wider">Join Room</label>
        <div class="flex gap-2">
          <input id="menu-room-code" type="text" maxlength="6" placeholder="ROOM CODE" value="${escapeHTML(prefilledJoinCode)}"
            class="flex-1 min-w-0 px-3 py-1.5 rounded-xl bg-slate-950 border border-slate-600 text-amber-300 font-display font-bold tracking-widest uppercase focus:outline-none focus:border-amber-400" />
          <button id="btn-menu-join-room" class="react-btn react-pass px-4 h-9 text-xs shrink-0">Join</button>
        </div>

        ${savedSession?.roomCode ? `
          <button id="btn-menu-reconnect" class="w-full py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 border border-amber-400/40 text-amber-200 font-bold text-[11px]">
            🔄 Reconnect to Room ${escapeHTML(savedSession.roomCode)}
          </button>
        ` : ''}
      </div>

      <div class="grid grid-cols-2 gap-2 pt-0.5">
        <button id="btn-menu-rules" class="py-2 rounded-xl bg-slate-800/90 hover:bg-slate-700 border border-slate-600 text-amber-200 font-bold text-[11px]">
          ? How to Play
        </button>
        <button id="btn-menu-settings" class="py-2 rounded-xl bg-slate-800/90 hover:bg-slate-700 border border-slate-600 text-slate-200 font-bold text-[11px]">
          ⚙️ Settings
        </button>
      </div>
    </div>
  `;

  const syncName = () => {
    const val = document.getElementById('menu-player-name').value.trim();
    if (val) settings.playerName = val;
    return settings.playerName;
  };

  document.getElementById('btn-menu-quick-play').onclick = async () => {
    sfx.play('click');
    const name = syncName();
    mpClient.errorMsg = '';
    if (state.mode === 'online' && mpClient.roomCode) {
      mpClient.leaveRoom(true);
    }
    try {
      await mpClient.quickPlay(name);
    } catch (_) {
      renderMainMenu();
    }
  };

  document.getElementById('btn-menu-create-room').onclick = async () => {
    sfx.play('click');
    const name = syncName();
    try {
      await mpClient.createRoom(name);
    } catch (_) {
      renderMainMenu();
    }
  };

  const joinRoomHandler = async () => {
    sfx.play('click');
    const name = syncName();
    const code = document.getElementById('menu-room-code').value.trim().toUpperCase();
    prefilledJoinCode = code;
    if (!code) {
      mpClient.errorMsg = 'Enter a room code to join.';
      renderMainMenu();
      return;
    }
    try {
      await mpClient.joinRoom(code, name);
    } catch (_) {
      renderMainMenu();
    }
  };

  document.getElementById('btn-menu-join-room').onclick = joinRoomHandler;
  document.getElementById('menu-room-code').onkeydown = (event) => {
    if (event.key === 'Enter') joinRoomHandler();
  };

  const resumeBtn = document.getElementById('btn-menu-resume');
  if (resumeBtn) resumeBtn.onclick = () => { sfx.play('click'); closeMainMenu(); };
  const resumeXBtn = document.getElementById('btn-menu-resume-x');
  if (resumeXBtn) resumeXBtn.onclick = () => { sfx.play('click'); closeMainMenu(); };
  const openRoomBtn = document.getElementById('btn-menu-open-room');
  if (openRoomBtn) {
    openRoomBtn.onclick = () => {
      sfx.play('click');
      closeMainMenu();
      if (mpClient.lobby && !mpClient.lobby.inMatch) mpClient.openBoardLobby();
      else if (uiFlow.onOpenLobby) uiFlow.onOpenLobby();
    };
  }

  const reconnectBtn = document.getElementById('btn-menu-reconnect');
  if (reconnectBtn) {
    reconnectBtn.onclick = async () => {
      sfx.play('click');
      syncName();
      try {
        await mpClient.reconnectSavedSession();
      } catch (_) {
        renderMainMenu();
      }
    };
  }

  document.getElementById('btn-menu-rules').onclick = () => {
    document.getElementById('btn-rules').click();
  };

  document.getElementById('btn-menu-settings').onclick = () => {
    syncName();
    document.getElementById('btn-settings').click();
  };
}

export function bindMainMenuUI() {
  uiFlow.onOpenMenu = openMainMenu;
  mpClient.onMainMenuRefresh = renderMainMenu;
}
