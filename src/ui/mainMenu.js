/**
 * Main Menu Landing Screen — Choose Solo vs AI Bots (2–5 players) or Online Multiplayer Rooms.
 */

import { settings } from '../config/settings.js';
import { state, uiFlow, escapeHTML } from '../state/gameState.js';
import { sfx } from '../audio/soundEngine.js';
import { mpClient } from '../network/multiplayerClient.js';

let selectedSoloCount = 4;

export function openMainMenu() {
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
          🌐 Open Room ${escapeHTML(activeRoomCode)} Lobby
        </button>
      ` : ''}

      <div>
        <label class="block text-[10px] font-extrabold text-slate-300 mb-1 uppercase tracking-wider">Your Display Name</label>
        <input id="menu-player-name" type="text" maxlength="14" value="${escapeHTML(settings.playerName)}"
          class="w-full px-3 py-1.5 rounded-xl bg-slate-900 border border-slate-600 text-white font-bold focus:outline-none focus:border-amber-400" />
      </div>

      <!-- Solo vs Bots Section -->
      <div class="bg-slate-900/70 p-3 rounded-xl border border-emerald-500/35 space-y-2">
        <div class="flex items-center justify-between">
          <div>
            <div class="font-display text-sm font-bold text-emerald-300">Solo vs AI Bots</div>
            <div class="text-[10px] text-slate-400">Offline practice table</div>
          </div>
          <div class="flex items-center gap-1">
            ${[2, 3, 4, 5].map(n => `
              <button data-solo-count="${n}" class="px-2 py-1 rounded-lg font-display font-bold text-[10.5px] transition ${selectedSoloCount === n ? 'bg-emerald-400 text-slate-950' : 'bg-slate-800 text-slate-300 hover:bg-slate-700'}">
                ${n}P
              </button>`).join('')}
          </div>
        </div>
        <button id="btn-menu-solo" class="react-btn react-pass w-full h-10 text-xs">
          <span>🤖 Play vs ${selectedSoloCount - 1} Bot${selectedSoloCount - 1 > 1 ? 's' : ''}</span>
        </button>
      </div>

      <!-- Online Multiplayer Section -->
      <div class="bg-slate-900/70 p-3 rounded-xl border border-sky-500/35 space-y-2">
        <div class="flex items-center justify-between">
          <div>
            <div class="font-display text-sm font-bold text-sky-300">Online Multiplayer</div>
            <div class="text-[10px] text-slate-400">2–5 players • Host can add AI bots</div>
          </div>
        </div>

        <button id="btn-menu-create-room" class="react-btn react-block w-full h-10 text-xs">
          <span>🌐 Create Multiplayer Room</span>
        </button>

        <div class="flex gap-2">
          <input id="menu-room-code" type="text" maxlength="6" placeholder="ROOM CODE"
            class="flex-1 px-3 py-1.5 rounded-xl bg-slate-950 border border-slate-600 text-amber-300 font-display font-bold tracking-widest uppercase focus:outline-none focus:border-amber-400" />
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

  panel.querySelectorAll('[data-solo-count]').forEach(btn => {
    btn.onclick = () => {
      sfx.play('click');
      selectedSoloCount = Number(btn.getAttribute('data-solo-count'));
      syncName();
      renderMainMenu();
    };
  });

  document.getElementById('btn-menu-solo').onclick = () => {
    sfx.play('click');
    syncName();
    mpClient.errorMsg = '';
    if (state.mode === 'online' && mpClient.roomCode) {
      mpClient.leaveRoom(true);
    }
    closeMainMenu();
    if (uiFlow.onNewMatch) uiFlow.onNewMatch(selectedSoloCount);
  };

  document.getElementById('btn-menu-create-room').onclick = async () => {
    sfx.play('click');
    const name = syncName();
    try {
      await mpClient.createRoom(name);
      closeMainMenu();
      if (uiFlow.onOpenLobby) uiFlow.onOpenLobby();
    } catch (_) {
      renderMainMenu();
    }
  };

  document.getElementById('btn-menu-join-room').onclick = async () => {
    sfx.play('click');
    const name = syncName();
    const code = document.getElementById('menu-room-code').value.trim().toUpperCase();
    if (!code) {
      mpClient.errorMsg = 'Enter a room code to join.';
      renderMainMenu();
      return;
    }
    try {
      await mpClient.joinRoom(code, name);
      closeMainMenu();
      if (uiFlow.onOpenLobby) uiFlow.onOpenLobby();
    } catch (_) {
      renderMainMenu();
    }
  };

  const resumeBtn = document.getElementById('btn-menu-resume');
  if (resumeBtn) resumeBtn.onclick = () => { sfx.play('click'); closeMainMenu(); };
  const resumeXBtn = document.getElementById('btn-menu-resume-x');
  if (resumeXBtn) resumeXBtn.onclick = () => { sfx.play('click'); closeMainMenu(); };
  const openRoomBtn = document.getElementById('btn-menu-open-room');
  if (openRoomBtn) openRoomBtn.onclick = () => { sfx.play('click'); if (uiFlow.onOpenLobby) uiFlow.onOpenLobby(); };

  const reconnectBtn = document.getElementById('btn-menu-reconnect');
  if (reconnectBtn) {
    reconnectBtn.onclick = async () => {
      sfx.play('click');
      syncName();
      try {
        await mpClient.reconnectSavedSession();
        closeMainMenu();
        if (uiFlow.onOpenLobby) uiFlow.onOpenLobby();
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
}
