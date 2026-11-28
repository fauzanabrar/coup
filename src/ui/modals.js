/**
 * Modals (Settings, Rules Guide, Match Log, End-Match Summary), Popovers, and Static UI Bindings.
 */

import { ROLES, ROLE_ORDER } from '../config/roles.js';
import { settings, applySpeedVars } from '../config/settings.js';
import { state, uiFlow, getPlayer, escapeHTML } from '../state/gameState.js';
import { sfx } from '../audio/soundEngine.js';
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

export function renderRulesModal() {
  document.getElementById('rules-body').innerHTML = `
    <div class="bg-slate-900/70 p-2.5 rounded-xl border border-amber-500/30 space-y-1">
      <div class="font-display text-xs font-bold text-amber-300">How to Play Coup (2–5 Players)</div>
      <p>Start with <strong>2 hidden cards</strong> (15-card deck: 3 per role) &amp; <strong>2 coins</strong> (1st player starts with 1 coin in 2-player games). Last survivor wins!</p>
      <p>• <strong>Bluff &amp; Challenge:</strong> Claim any role action or block. Anyone can challenge <em>before</em> a block occurs — truth wins &amp; swaps the card with the deck; a bluff loses 1 card.</p>
      <p>• <strong>Assassinate Cost:</strong> Costs 3 coins upfront — <strong>refunded</strong> if caught bluffing by a challenge, <strong>lost</strong> if blocked by Countess.</p>
      <p>• <strong>General Actions:</strong> <strong>Income +1</strong> (safe), <strong>Foreign Aid +2</strong> (Baron blocks), <strong>RAID -7</strong> (unblockable; <strong>mandatory at 10+ coins</strong>).</p>
    </div>
    <div class="font-display text-xs font-bold text-amber-300 pt-1">The 5 Character Roles</div>
    ${ROLE_ORDER.map(rid => {
      const r = ROLES[rid];
      return `
        <div class="flex items-center gap-2.5 bg-slate-900/70 p-2 rounded-xl border border-slate-700/80">
          <div class="w-10 h-14 rounded-md overflow-hidden border-2 shrink-0" style="border-color:${r.color}">
            ${getRolePortraitSVG(rid)}
          </div>
          <div class="min-w-0">
            <div class="font-display text-xs font-bold text-white flex items-center gap-1">${getRoleIconMini(rid)} ${r.name}</div>
            <div class="text-[10px] font-extrabold text-emerald-300">${r.actionName} • <span class="text-sky-300">${r.blockName}</span></div>
            <div class="text-[10px] text-slate-300 leading-snug mt-0.5">${r.desc}</div>
          </div>
        </div>`;
    }).join('')}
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
      ${getPlayerAvatarSVG(myId)}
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

  document.getElementById('btn-settings').onclick = () => {
    sfx.play('click');
    closePopovers();
    document.getElementById('input-player-name').value = settings.playerName;
    syncAudioButtons();
    syncTimerToggle();
    syncSpeedButtons();
    document.getElementById('settings-overlay').classList.add('active');
  };

  document.getElementById('close-settings').onclick = () => {
    sfx.play('click');
    document.getElementById('settings-overlay').classList.remove('active');
  };

  document.getElementById('btn-save-settings').onclick = () => {
    sfx.play('click');
    const val = document.getElementById('input-player-name').value.trim();
    if (val) {
      settings.playerName = val;
      if (state.mode === 'solo') {
        const human = getPlayer(1);
        if (human) human.name = val;
        renderAllSeats();
      }
    }
    document.getElementById('settings-overlay').classList.remove('active');
  };

  document.getElementById('btn-new-match-settings').onclick = () => {
    sfx.play('click');
    const val = document.getElementById('input-player-name').value.trim();
    if (val) settings.playerName = val;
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
        document.getElementById(id).classList.remove('active');
      }
    });
  });
}
