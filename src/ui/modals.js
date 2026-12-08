/**
 * Modals (Settings, Rules Guide, Match Log, End-Match Summary), Popovers, and Static UI Bindings.
 */

import { ROLES, ROLE_ORDER } from '../config/roles.js';
import { settings, applySpeedVars, AVATAR_OPTIONS } from '../config/settings.js';
import { state, uiFlow, getPlayer, escapeHTML } from '../state/gameState.js';
import { sfx } from '../audio/soundEngine.js';
import { mpClient } from '../network/multiplayerClient.js';
import { getRolePortraitSVG, getRoleIconMini, getPlayerAvatarSVG } from './svgAssets.js';
import { renderAllSeats, showEmoteOnPlayer, showQuickChatOnPlayer } from './seatRenderer.js';
import { bindTargetSelectionButtons } from './actionDock.js';

const PILL_ON_CLASS = 'px-3 py-1 rounded-full font-display font-bold text-[11px] bg-emerald-500 text-slate-950';
const PILL_OFF_CLASS = 'px-3 py-1 rounded-full font-display font-bold text-[11px] bg-slate-600 text-slate-200';

function updateTogglePill(el, isOn) {
  el.textContent = isOn ? 'ON' : 'OFF';
  el.className = isOn ? PILL_ON_CLASS : PILL_OFF_CLASS;
}

export function closePopovers() {
  document.getElementById('emote-popover').classList.remove('active');
  document.getElementById('chat-popover').classList.remove('active');
}

export function syncAudioButtons() {
  sfx.enabled = settings.sfx;
  const btn = document.getElementById('btn-audio');
  const onIcon = document.getElementById('icon-audio-on');
  const offIcon = document.getElementById('icon-audio-off');
  const toggleSfx = document.getElementById('toggle-sfx');

  btn.classList.toggle('muted', !settings.sfx);
  onIcon.classList.toggle('hidden', !settings.sfx);
  offIcon.classList.toggle('hidden', settings.sfx);
  updateTogglePill(toggleSfx, settings.sfx);
}

export function syncTimerToggle() {
  updateTogglePill(document.getElementById('toggle-timer'), settings.timerEnabled);
}

export function syncSpeedButtons() {
  document.querySelectorAll('.speed-opt').forEach(btn => {
    const active = btn.getAttribute('data-speed') === settings.animSpeed;
    btn.className = active
      ? 'speed-opt py-1.5 rounded-lg text-[10.5px] font-bold bg-amber-400 text-slate-950 border border-amber-200'
      : 'speed-opt py-1.5 rounded-lg text-[10.5px] font-bold bg-slate-800 text-slate-300 border border-slate-700';
  });
}

export function renderAvatarPicker() {
  const container = document.getElementById('settings-avatar-picker');
  if (!container) return;

  const currentOpt = AVATAR_OPTIONS.find(a => a.id === settings.avatarId) || AVATAR_OPTIONS[0];
  container.innerHTML = `
    <div class="flex items-center justify-between mb-1.5">
      <div class="font-extrabold text-slate-100">Character Photo</div>
      <span class="text-[10px] font-bold text-amber-300">${escapeHTML(currentOpt.label)}</span>
    </div>
    <div class="grid grid-cols-5 gap-2">
      ${AVATAR_OPTIONS.map(opt => {
        const selected = settings.avatarId === opt.id;
        return `
          <button type="button" class="avatar-opt flex flex-col items-center gap-0.5 group" data-avatar-id="${opt.id}" title="${escapeHTML(opt.label)}">
            <div class="w-11 h-11 rounded-full overflow-hidden border-2 transition ${selected ? 'border-amber-300 ring-2 ring-amber-400/60 scale-105 shadow-lg' : 'border-slate-600 opacity-75 group-hover:opacity-100 group-hover:border-slate-400'}">
              ${getPlayerAvatarSVG(opt.id)}
            </div>
            <span class="text-[9px] font-extrabold leading-tight truncate max-w-full ${selected ? 'text-amber-300' : 'text-slate-400'}">${escapeHTML(opt.label)}</span>
          </button>`;
      }).join('')}
    </div>
  `;

  container.querySelectorAll('.avatar-opt').forEach(btn => {
    btn.onclick = () => {
      sfx.play('click');
      settings.avatarId = btn.getAttribute('data-avatar-id');
      renderAvatarPicker();
      const menuPreview = document.getElementById('menu-avatar-preview');
      if (menuPreview) menuPreview.innerHTML = getPlayerAvatarSVG(settings.avatarId);
      if (state.mode === 'solo') {
        const human = getPlayer(1);
        if (human) human.avatarId = settings.avatarId;
        renderAllSeats();
      } else if (mpClient.roomCode) {
        mpClient.updateProfile(settings.playerName, settings.avatarId);
      }
    };
  });
}

export function renderRulesModal() {
  document.getElementById('rules-body').innerHTML = `
    <div class="bg-slate-900/75 p-3 rounded-xl border border-amber-500/35 space-y-2">
      <div class="font-display text-xs font-bold text-amber-300 flex items-center gap-1.5 pb-1.5 border-b border-amber-500/20">
        <span>🎲</span><span>Quick Rules (2–5 Players)</span>
      </div>
      <div class="space-y-1.5 text-[10.5px] leading-relaxed">
        <p class="flex items-start gap-1.5">
          <span class="text-amber-400 shrink-0">•</span>
          <span>
            <strong class="text-amber-200">Setup:</strong>
            <strong class="text-white">2 hidden cards</strong> &amp; <strong class="text-amber-300">2 🪙</strong>
            <span class="text-slate-400">(1 🪙 for 1st player in 2P)</span>.
          </span>
        </p>
        <p class="flex items-start gap-1.5">
          <span class="text-emerald-400 shrink-0">•</span>
          <span>
            <strong class="text-emerald-300">Goal:</strong>
            Lose both cards = <strong class="text-rose-300">eliminated</strong>.
            <strong class="text-amber-200">Last survivor wins!</strong>
          </span>
        </p>
      </div>
    </div>

    <div class="bg-slate-900/75 p-3 rounded-xl border border-emerald-500/30 space-y-2">
      <div class="font-display text-xs font-bold text-emerald-300 flex items-center gap-1.5 pb-1.5 border-b border-emerald-500/20">
        <span>⚡</span><span>Basic Actions</span>
        <span class="text-[9.5px] font-bold text-slate-400 ml-0.5">(Anyone)</span>
      </div>
      <div class="space-y-2 text-[10.5px] leading-relaxed">
        <div class="flex items-start gap-2.5">
          <span class="shrink-0 w-[88px] text-center px-1.5 py-0.5 rounded-md bg-amber-500/15 text-amber-300 font-extrabold text-[10px] border border-amber-500/30">Income +1 🪙</span>
          <span class="pt-0.5"><strong class="text-emerald-300">Safe</strong> — unblockable &amp; unchallengeable.</span>
        </div>
        <div class="flex items-start gap-2.5">
          <span class="shrink-0 w-[88px] text-center px-1.5 py-0.5 rounded-md bg-emerald-500/15 text-emerald-300 font-extrabold text-[10px] border border-emerald-500/30">Aid +2 🪙</span>
          <span class="pt-0.5">Blocked by <strong class="text-sky-300">Baron</strong>.</span>
        </div>
        <div class="flex items-start gap-2.5">
          <span class="shrink-0 w-[88px] text-center px-1.5 py-0.5 rounded-md bg-orange-500/15 text-orange-300 font-extrabold text-[10px] border border-orange-500/30">RAID -7 🪙</span>
          <span class="pt-0.5">Target loses 1 card • <strong class="text-orange-200">Unblockable</strong> • <strong class="text-amber-300">Mandatory at 10+ 🪙</strong>.</span>
        </div>
      </div>
    </div>

    <div class="bg-slate-900/75 p-3 rounded-xl border border-rose-500/35 space-y-2">
      <div class="font-display text-xs font-bold text-rose-300 flex items-center gap-1.5 pb-1.5 border-b border-rose-500/20">
        <span>🎭</span><span>Bluff, Challenge &amp; Block</span>
      </div>
      <div class="space-y-1.5 text-[10.5px] leading-relaxed">
        <p class="flex items-start gap-1.5">
          <span class="text-purple-400 shrink-0">•</span>
          <span><strong class="text-purple-300">Bluff:</strong> Claim any role action or block anytime.</span>
        </p>
        <p class="flex items-start gap-1.5">
          <span class="text-rose-400 shrink-0">•</span>
          <span>
            <strong class="text-rose-300">Challenge</strong> <span class="text-slate-400">(before Block)</span>:
            <strong class="text-emerald-300">True</strong> → swap card, challenger loses 1 •
            <strong class="text-rose-300">Bluff</strong> → bluffer loses 1 &amp; fails.
          </span>
        </p>
        <p class="flex items-start gap-1.5">
          <span class="text-sky-400 shrink-0">•</span>
          <span>
            <strong class="text-sky-300">Block:</strong> Target only for <strong class="text-red-300">Steal</strong> / <strong class="text-emerald-300">Assassinate</strong>.
            <strong class="text-rose-200">Blocks can be challenged.</strong>
          </span>
        </p>
        <p class="flex items-start gap-1.5">
          <span class="text-emerald-400 shrink-0">•</span>
          <span>
            <strong class="text-emerald-300">Assassinate -3 🪙:</strong>
            <strong class="text-emerald-200">Refunded</strong> if caught bluffing •
            <strong class="text-rose-300">Spent</strong> if blocked.
          </span>
        </p>
      </div>
    </div>

    <div class="space-y-2 pt-1">
      <div class="font-display text-xs font-bold text-amber-300 px-0.5">Characters (3 copies each)</div>
      ${ROLE_ORDER.map(rid => {
        const r = ROLES[rid];
        const hasAction = r.actionName !== 'No Action';
        const hasBlock = r.blockName !== 'No Block';
        return `
          <div class="flex items-start gap-3 bg-slate-900/75 p-2.5 rounded-xl border border-slate-700/80">
            <div class="w-10 h-14 rounded-md overflow-hidden border-2 shrink-0 mt-0.5" style="border-color:${r.color}">
              ${getRolePortraitSVG(rid)}
            </div>
            <div class="min-w-0 flex-1 space-y-1">
              <div class="font-display text-xs font-bold text-white flex items-center gap-1">${getRoleIconMini(rid)} ${escapeHTML(r.name)}</div>
              <div class="text-[10px] font-extrabold leading-tight">
                <span class="${hasAction ? 'text-emerald-300' : 'text-slate-400'}">${escapeHTML(r.actionName)}</span>
                <span class="text-slate-500 mx-1">•</span>
                <span class="${hasBlock ? 'text-sky-300' : 'text-slate-400'}">${escapeHTML(r.blockName)}</span>
              </div>
              <p class="text-[10.5px] text-slate-300 leading-relaxed">${escapeHTML(r.desc)}</p>
            </div>
          </div>`;
      }).join('')}
    </div>
  `;
}

export function renderLogList() {
  const list = document.getElementById('log-list');
  if (!list) return;
  if (state.logs.length === 0) {
    list.innerHTML = `<div class="text-center text-slate-400 py-8">No actions recorded yet.</div>`;
    return;
  }

  const colors = {
    info: 'border-slate-600 text-slate-300',
    action: 'border-emerald-500/60 text-emerald-200',
    attack: 'border-amber-500/70 text-amber-200',
    challenge: 'border-rose-500 text-rose-200',
    block: 'border-sky-500 text-sky-200',
    win: 'border-yellow-400 text-yellow-200',
    loss: 'border-red-500/80 text-red-300',
    elim: 'border-rose-600 bg-rose-950/50 text-rose-200 font-extrabold'
  };

  list.innerHTML = state.logs.map(entry => `
    <div class="px-2 py-1.5 rounded-lg bg-slate-900/70 border-l-2 ${colors[entry.type] || colors.info}">
      <span class="text-[9.5px] font-black text-slate-400 mr-1">[T${entry.turn}]</span>
      <span>${escapeHTML(entry.text)}</span>
    </div>
  `).join('');
}

export function openMatchSummaryModal(humanWon, winner) {
  const myId = state.mySeatId || 1;
  const localPlayer = getPlayer(myId);
  const winBonus = humanWon ? 300 : -100;
  const chalWinCoins = state.stats.humanChallengesWon * 25;
  const chalLoseCoins = state.stats.humanChallengesLost * -25;
  const totalDelta = winBonus + chalWinCoins + chalLoseCoins;

  const replayLabel = state.mode === 'online' ? 'Back to Lobby' : 'Play Again';

  const panel = document.getElementById('summary-content');
  panel.innerHTML = `
    <div class="font-display text-2xl font-extrabold tracking-wide mb-2 ${humanWon ? 'text-amber-300' : 'text-rose-400'}">
      ${humanWon ? 'VICTORY!' : 'DEFEAT'}
    </div>
    <div class="w-14 h-14 mx-auto rounded-full border-2 border-amber-400 overflow-hidden mb-1 shadow-lg">
      ${getPlayerAvatarSVG(localPlayer?.avatarId || (state.mode === 'solo' ? settings.avatarId : myId))}
    </div>
    <div class="font-display font-bold text-sm text-white mb-3">${escapeHTML(localPlayer ? localPlayer.name : 'You')}</div>

    <div class="bg-slate-900/70 rounded-xl p-3 space-y-1.5 text-xs font-bold border border-slate-700/70 mb-4">
      <div class="flex justify-between">
        <span class="text-slate-300">Winner</span>
        <span class="text-amber-300">${escapeHTML(winner ? winner.name : '-')}</span>
      </div>
      <div class="flex justify-between">
        <span class="text-slate-300">Match Result</span>
        <span class="${humanWon ? 'text-emerald-400' : 'text-rose-400'}">${winBonus > 0 ? '+' : ''}${winBonus} pts</span>
      </div>
      <div class="flex justify-between">
        <span class="text-slate-300">Challenges Won (${state.stats.humanChallengesWon})</span>
        <span class="text-emerald-400">+${chalWinCoins} pts</span>
      </div>
      <div class="flex justify-between">
        <span class="text-slate-300">Challenges Lost (${state.stats.humanChallengesLost})</span>
        <span class="text-rose-400">${chalLoseCoins} pts</span>
      </div>
      <div class="border-t border-slate-700 pt-1.5 flex justify-between text-sm">
        <span class="text-amber-200">Match Score</span>
        <span class="${totalDelta >= 0 ? 'text-amber-300' : 'text-rose-300'}">${totalDelta >= 0 ? '+' : ''}${totalDelta} pts</span>
      </div>
    </div>

    <div class="grid grid-cols-2 gap-2.5">
      <button id="btn-summary-menu" class="react-btn react-block">Main Menu</button>
      <button id="btn-summary-replay" class="react-btn react-pass">${replayLabel}</button>
    </div>
    <button id="btn-summary-close" class="w-full mt-2 py-1.5 rounded-xl bg-slate-800/80 hover:bg-slate-700 text-slate-300 font-bold text-[11px]">View Table</button>
  `;

  document.getElementById('summary-overlay').classList.add('active');
  document.getElementById('btn-summary-close').onclick = () => {
    sfx.play('click');
    document.getElementById('summary-overlay').classList.remove('active');
  };
  document.getElementById('btn-summary-menu').onclick = () => {
    sfx.play('click');
    document.getElementById('summary-overlay').classList.remove('active');
    if (uiFlow.onOpenMenu) uiFlow.onOpenMenu();
  };
  document.getElementById('btn-summary-replay').onclick = () => {
    sfx.play('click');
    document.getElementById('summary-overlay').classList.remove('active');
    if (state.mode === 'online' && uiFlow.onOpenLobby) uiFlow.onOpenLobby();
    else if (uiFlow.onNewMatch) uiFlow.onNewMatch();
  };
}

export function bindStaticUI({ onNewMatch }) {
  uiFlow.onNewMatch = onNewMatch;
  uiFlow.onLogUpdated = renderLogList;
  bindTargetSelectionButtons();

  document.getElementById('btn-home').onclick = () => {
    sfx.play('click');
    closePopovers();
    if (uiFlow.onOpenMenu) uiFlow.onOpenMenu();
  };

  const commitSettingsName = (syncRemote = false) => {
    const val = document.getElementById('input-player-name').value.trim();
    if (val) {
      settings.playerName = val;
      const menuNameEl = document.getElementById('menu-player-name');
      if (menuNameEl) menuNameEl.value = settings.playerName;
      if (state.mode === 'solo') {
        const human = getPlayer(1);
        if (human) human.name = settings.playerName;
        renderAllSeats();
      }
    }
    if (syncRemote && mpClient.roomCode) {
      mpClient.updateProfile(settings.playerName, settings.avatarId);
    }
  };

  document.getElementById('btn-settings').onclick = () => {
    sfx.play('click');
    closePopovers();
    document.getElementById('input-player-name').value = settings.playerName;
    renderAvatarPicker();
    syncAudioButtons();
    syncTimerToggle();
    syncSpeedButtons();
    document.getElementById('settings-overlay').classList.add('active');
  };

  document.getElementById('input-player-name').oninput = () => commitSettingsName(false);

  document.getElementById('close-settings').onclick = () => {
    sfx.play('click');
    commitSettingsName(true);
    document.getElementById('settings-overlay').classList.remove('active');
  };

  document.getElementById('btn-save-settings').onclick = () => {
    sfx.play('click');
    commitSettingsName(true);
    document.getElementById('settings-overlay').classList.remove('active');
  };

  document.getElementById('btn-new-match-settings').onclick = () => {
    sfx.play('click');
    commitSettingsName(true);
    if (state.mode === 'online' && uiFlow.onOpenLobby) {
      document.getElementById('settings-overlay').classList.remove('active');
      uiFlow.onOpenLobby();
    } else {
      onNewMatch();
    }
  };

  document.getElementById('toggle-sfx').onclick = () => {
    settings.sfx = !settings.sfx;
    syncAudioButtons();
    if (settings.sfx) sfx.play('click');
  };

  document.getElementById('toggle-timer').onclick = () => {
    settings.timerEnabled = !settings.timerEnabled;
    syncTimerToggle();
    sfx.play('click');
  };

  document.querySelectorAll('.speed-opt').forEach(btn => {
    btn.onclick = () => {
      sfx.play('click');
      settings.animSpeed = btn.getAttribute('data-speed');
      applySpeedVars();
      syncSpeedButtons();
    };
  });

  document.getElementById('btn-rules').onclick = () => {
    sfx.play('click');
    closePopovers();
    renderRulesModal();
    document.getElementById('rules-overlay').classList.add('active');
  };
  document.getElementById('close-rules').onclick = () => {
    sfx.play('click');
    document.getElementById('rules-overlay').classList.remove('active');
  };

  document.getElementById('btn-log').onclick = () => {
    sfx.play('click');
    closePopovers();
    renderLogList();
    document.getElementById('log-overlay').classList.add('active');
  };
  document.getElementById('close-log').onclick = () => {
    sfx.play('click');
    document.getElementById('log-overlay').classList.remove('active');
  };

  document.getElementById('btn-audio').onclick = () => {
    settings.sfx = !settings.sfx;
    syncAudioButtons();
    if (settings.sfx) sfx.play('click');
  };

  document.getElementById('btn-emotes').onclick = e => {
    e.stopPropagation();
    sfx.play('click');
    document.getElementById('chat-popover').classList.remove('active');
    document.getElementById('emote-popover').classList.toggle('active');
  };
  document.querySelectorAll('.emote-opt').forEach(btn => {
    btn.onclick = () => {
      closePopovers();
      const emote = btn.getAttribute('data-emote');
      if (state.mode === 'online' && uiFlow.onSendEmote) uiFlow.onSendEmote(emote);
      else showEmoteOnPlayer(state.mySeatId || 1, emote);
    };
  });

  document.getElementById('btn-chat').onclick = e => {
    e.stopPropagation();
    sfx.play('click');
    document.getElementById('emote-popover').classList.remove('active');
    document.getElementById('chat-popover').classList.toggle('active');
  };
  document.querySelectorAll('.chat-opt').forEach(btn => {
    btn.onclick = () => {
      closePopovers();
      const msg = btn.getAttribute('data-msg');
      if (state.mode === 'online' && uiFlow.onSendChat) uiFlow.onSendChat(msg);
      else showQuickChatOnPlayer(state.mySeatId || 1, msg);
    };
  });

  document.addEventListener('click', e => {
    if (!e.target.closest('.quick-popover') && !e.target.closest('#btn-emotes') && !e.target.closest('#btn-chat')) {
      closePopovers();
    }
  });

  ['card-info-overlay', 'rules-overlay', 'log-overlay', 'settings-overlay'].forEach(id => {
    document.getElementById(id).addEventListener('click', e => {
      if (e.target.id === id) {
        sfx.play('click');
        if (id === 'settings-overlay') commitSettingsName(true);
        document.getElementById(id).classList.remove('active');
      }
    });
  });
}
