/**
 * Bottom Action Dock, Target Selection Dimmer, and Reaction Buttons (Pass / Challenge / Block).
 */

import { ROLES } from '../config/roles.js';
import { ACTION_HINTS, TARGET_ACTION_LABELS } from '../config/actions.js';
import { state, uiFlow, getPlayer, hasAliveRole, escapeHTML } from '../state/gameState.js';
import { canPerformAssassinate, canPerformRaid, mustPerformRaid, getEligibleTargets } from '../game/rules.js';
import { sfx } from '../audio/soundEngine.js';
import { getRoleIconMini } from './svgAssets.js';
import { startTimerRing, stopTimer } from './animations.js';
import { renderAllSeats } from './seatRenderer.js';

export function renderBottomTrayWaiting(message) {
  const localPlayer = getPlayer(state.mySeatId || 1);
  const tray = document.getElementById('bottom-tray');

  if (localPlayer && localPlayer.eliminated && !state.matchOver) {
    const actionLabel = state.mode === 'online' ? 'Lobby' : 'New Match';
    tray.innerHTML = `
      <div class="flex items-center justify-between gap-2 h-full px-1">
        <div class="min-w-0">
          <div class="font-display text-xs font-bold text-rose-300">Eliminated — Spectating</div>
          <div class="text-[10.5px] font-bold text-slate-400 truncate">${escapeHTML(message)}</div>
        </div>
        <button id="btn-spectate-new" class="px-3.5 py-2 rounded-xl font-display font-bold text-xs bg-amber-400 text-slate-950 shadow shrink-0">
          ${actionLabel}
        </button>
      </div>`;
    document.getElementById('btn-spectate-new').onclick = () => {
      sfx.play('click');
      if (state.mode === 'online' && uiFlow.onOpenLobby) uiFlow.onOpenLobby();
      else if (uiFlow.onNewMatch) uiFlow.onNewMatch();
    };
    return;
  }

  tray.innerHTML = `
    <div class="flex flex-col items-center justify-center h-full">
      <div class="font-display text-xs font-semibold text-amber-100/90 text-center truncate w-full px-2">
        ${escapeHTML(message)}
      </div>
    </div>`;
}

export function resolveHumanAction(actionObj) {
  if (!uiFlow.pendingHumanResolver) return;
  stopTimer();
  const fn = uiFlow.pendingHumanResolver;
  uiFlow.pendingHumanResolver = null;
  fn(actionObj);
}

export function renderHumanActionBar() {
  const myId = state.mySeatId || 1;
  const localPlayer = getPlayer(myId);
  const mustRaid = mustPerformRaid(localPlayer);
  const canRaid = canPerformRaid(localPlayer);
  const canAssassinate = canPerformAssassinate(localPlayer);

  const hasBandits = hasAliveRole(localPlayer, 'BANDITS');
  const hasShadow = hasAliveRole(localPlayer, 'SHADOW');
  const hasMagician = hasAliveRole(localPlayer, 'MAGICIAN');
  const hasBaron = hasAliveRole(localPlayer, 'BARON');

  const roleSub = (roleName, owned, lockMsg = '') => {
    if (lockMsg) return `<span class="act-btn-sub act-tag-lock">${lockMsg}</span>`;
    return owned
      ? `<span class="act-btn-sub act-tag-owned">${roleName} ✓</span>`
      : `<span class="act-btn-sub act-tag-bluff">Bluff ${roleName}</span>`;
  };

  const genSub = (label, lockMsg = '') => {
    if (lockMsg) return `<span class="act-btn-sub act-tag-lock">${lockMsg}</span>`;
    return `<span class="act-btn-sub act-tag-safe">${label}</span>`;
  };

  const assassinateLock = mustRaid ? 'Must RAID!' : (!canAssassinate ? 'Need 3 🪙' : '');
  const mustRaidLock = mustRaid ? 'Must RAID!' : '';
  const raidSub = mustRaid ? 'MANDATORY!' : (canRaid ? 'Unblockable' : 'Need 7 🪙');

  const defaultHint = mustRaid
    ? '10+ coins! You MUST launch a RAID (-7 coins) on a player'
    : 'Your turn — green tags (✓) are cards you actually hold; amber are bluffs';

  const tray = document.getElementById('bottom-tray');
  tray.innerHTML = `
    <div class="action-dock-grid">
      <div class="action-grid-6">
        <button class="act-btn act-steal" id="act-steal" data-hint="STEAL" ${mustRaid ? 'disabled' : ''}>
          <span class="act-btn-main"><span>🎭</span><span>Steal +2</span></span>
          ${roleSub('BANDITS', hasBandits, mustRaidLock)}
        </button>
        <button class="act-btn act-assassinate" id="act-assassinate" data-hint="ASSASSINATE" ${!canAssassinate ? 'disabled' : ''}>
          <span class="act-btn-main"><span>🗡️</span><span>Kill -3</span></span>
          ${roleSub('SHADOW', hasShadow, assassinateLock)}
        </button>
        <button class="act-btn act-exchange" id="act-exchange" data-hint="EXCHANGE" ${mustRaid ? 'disabled' : ''}>
          <span class="act-btn-main"><span>✨</span><span>Swap 2</span></span>
          ${roleSub('MAGICIAN', hasMagician, mustRaidLock)}
        </button>

        <button class="act-btn act-income" id="act-income" data-hint="INCOME" ${mustRaid ? 'disabled' : ''}>
          <span class="act-btn-main"><span>🪙</span><span>Income +1</span></span>
          ${genSub('Safe', mustRaidLock)}
        </button>
        <button class="act-btn act-aid" id="act-aid" data-hint="FOREIGN_AID" ${mustRaid ? 'disabled' : ''}>
          <span class="act-btn-main"><span>📜</span><span>Aid +2</span></span>
          ${genSub('Blk: Baron', mustRaidLock)}
        </button>
        <button class="act-btn act-tax" id="act-tax" data-hint="TAX" ${mustRaid ? 'disabled' : ''}>
          <span class="act-btn-main"><span>🎩</span><span>Tax +3</span></span>
          ${roleSub('BARON', hasBaron, mustRaidLock)}
        </button>
      </div>

      <button class="raid-btn ${canRaid ? 'raid-ready' : ''} ${mustRaid ? 'raid-mandatory' : ''}" id="act-raid" data-hint="RAID" ${!canRaid ? 'disabled' : ''}>
        <span class="text-sm leading-none">⚔️</span>
        <span class="font-display text-[11px] font-extrabold tracking-wide leading-none">RAID</span>
        <span class="text-[9.5px] font-black leading-none">-7 🪙</span>
        <span class="text-[8px] font-black leading-none opacity-90">${raidSub}</span>
      </button>
    </div>

    <div class="dock-hint-strip ${mustRaid ? 'text-amber-300' : ''}" id="dock-hint-strip">
      ${escapeHTML(defaultHint)}
    </div>
  `;

  const hintStrip = document.getElementById('dock-hint-strip');
  tray.querySelectorAll('[data-hint]').forEach(btn => {
    const key = btn.getAttribute('data-hint');
    const showHint = () => {
      hintStrip.textContent = ACTION_HINTS[key] || defaultHint;
    };
    const resetHint = () => {
      hintStrip.textContent = defaultHint;
    };
    btn.addEventListener('mouseenter', showHint);
    btn.addEventListener('focus', showHint);
    btn.addEventListener('mouseleave', resetHint);
    btn.addEventListener('blur', resetHint);
  });

  const bind = (id, fn) => {
    const el = document.getElementById(id);
    if (el) {
      el.onclick = () => {
        if (el.disabled) return;
        sfx.play('click');
        fn();
      };
    }
  };

  bind('act-income', () => resolveHumanAction({ type: 'INCOME' }));
  bind('act-aid', () => resolveHumanAction({ type: 'FOREIGN_AID' }));
  bind('act-tax', () => resolveHumanAction({ type: 'TAX' }));
  bind('act-exchange', () => resolveHumanAction({ type: 'EXCHANGE' }));
  bind('act-steal', () => openTargetSelection('STEAL'));
  bind('act-assassinate', () => openTargetSelection('ASSASSINATE'));
  bind('act-raid', () => openTargetSelection('RAID'));
}

function updateTargetSelectionUI() {
  const ctx = uiFlow.targetSelectionCtx;
  if (!ctx) return;

  const titleEl = document.getElementById('target-title');
  const subEl = document.getElementById('target-subtitle');
  const confirmBtn = document.getElementById('btn-target-confirm');

  if (ctx.selectedId) {
    const p = getPlayer(ctx.selectedId);
    titleEl.textContent = `Target: ${p ? p.name : `Seat ${ctx.selectedId}`}`;
    subEl.textContent = TARGET_ACTION_LABELS[ctx.actionType];
    confirmBtn.disabled = false;
    confirmBtn.classList.remove('opacity-50');
  } else {
    titleEl.textContent = 'Select a target player';
    subEl.textContent = TARGET_ACTION_LABELS[ctx.actionType];
    confirmBtn.disabled = true;
    confirmBtn.classList.add('opacity-50');
  }
}

export function selectTargetOpponent(playerId) {
  const ctx = uiFlow.targetSelectionCtx;
  if (!ctx || !ctx.eligibleIds.includes(playerId)) return;
  sfx.play('click');
  ctx.selectedId = playerId;
  updateTargetSelectionUI();
  renderAllSeats();
}

export function openTargetSelection(actionType) {
  const myId = state.mySeatId || 1;
  const eligible = getEligibleTargets(myId, actionType, state);
  if (eligible.length === 0) return;

  uiFlow.targetSelectionCtx = {
    actionType,
    eligibleIds: eligible.map(p => p.id),
    selectedId: eligible.length === 1 ? eligible[0].id : null
  };

  document.getElementById('target-dimmer').classList.add('active');
  updateTargetSelectionUI();
  renderAllSeats();
}

export function closeTargetSelection() {
  uiFlow.targetSelectionCtx = null;
  document.getElementById('target-dimmer').classList.remove('active');
  renderAllSeats();
}

export function bindTargetSelectionButtons() {
  uiFlow.onSelectTarget = selectTargetOpponent;

  document.getElementById('btn-target-cancel').onclick = () => {
    sfx.play('click');
    closeTargetSelection();
  };

  document.getElementById('btn-target-confirm').onclick = () => {
    const ctx = uiFlow.targetSelectionCtx;
    if (!ctx || !ctx.selectedId) return;
    sfx.play('click');
    const act = { type: ctx.actionType, targetId: ctx.selectedId };
    closeTargetSelection();
    resolveHumanAction(act);
  };
}

/**
 * Renders fixed-grid Reaction Buttons (Pass / Challenge / Block) with a persistent countdown bar.
 */
export function promptHumanReaction({
  promptText,
  canChallenge,
  canBlock,
  blockRoles = [],
  durationMs = 15000,
  forceTimer = false
}) {
  return new Promise((resolve, reject) => {
    const currentMatchId = state.matchId;
    const myId = state.mySeatId || 1;
    const localPlayer = getPlayer(myId);
    let settled = false;

    const finish = choice => {
      if (settled) return;
      settled = true;
      stopTimer();
      uiFlow.pendingHumanResolver = null;
      if (state.matchId !== currentMatchId) reject(new Error('MATCH_CANCELLED'));
      else resolve(choice);
    };

    uiFlow.pendingHumanResolver = finish;

    const syncBarFillNow = () => {
      const fillEl = document.getElementById('react-timer-fill');
      if (!fillEl || !state.activeTimer?.durationMs) return;
      const elapsed = Date.now() - state.activeTimer.startedAt;
      const frac = Math.max(0, 1 - elapsed / state.activeTimer.durationMs);
      fillEl.style.width = `${(frac * 100).toFixed(1)}%`;
      if (frac < 0.3) fillEl.classList.add('urgent');
    };

    const renderMainButtons = () => {
      const tray = document.getElementById('bottom-tray');
      const singleRole = blockRoles.length === 1 ? blockRoles[0] : null;
      const holdsSingle = singleRole && localPlayer && hasAliveRole(localPlayer, singleRole);
      const holdsAnyBlock = blockRoles.some(r => localPlayer && hasAliveRole(localPlayer, r));

      const blockMainLabel = singleRole ? `Block (${ROLES[singleRole].name})` : 'Block';
      const blockSubLabel = singleRole
        ? (holdsSingle ? 'You hold ✓' : 'Bluff!')
        : (holdsAnyBlock ? 'You hold ✓' : 'Choose role');

      tray.innerHTML = `
        <div class="reaction-bar-wrap">
          <div class="reaction-prompt-box">${escapeHTML(promptText)}</div>
          <div class="reaction-timer-track">
            <div class="reaction-timer-fill" id="react-timer-fill"></div>
          </div>
          <div class="reaction-btn-grid">
            <button id="react-btn-pass" class="react-btn react-pass">
              <span class="react-btn-row"><span>👍</span><span>Pass</span></span>
              <span class="react-btn-sub">Allow</span>
            </button>
            ${canChallenge ? `
              <button id="react-btn-challenge" class="react-btn react-challenge">
                <span class="react-btn-row"><span>👎</span><span>Challenge</span></span>
                <span class="react-btn-sub">Catch bluff!</span>
              </button>` : ''}
            ${canBlock ? `
              <button id="react-btn-block" class="react-btn react-block">
                <span class="react-btn-row"><span>🛡️</span><span>${blockMainLabel}</span></span>
                <span class="react-btn-sub ${holdsAnyBlock ? 'text-emerald-200' : 'text-amber-200'}">${blockSubLabel}</span>
              </button>` : ''}
          </div>
        </div>
      `;

      syncBarFillNow();

      document.getElementById('react-btn-pass').onclick = () => {
        sfx.play('pass');
        finish({ decision: 'PASS' });
      };
      if (canChallenge) {
        document.getElementById('react-btn-challenge').onclick = () => {
          sfx.play('challenge');
          finish({ decision: 'CHALLENGE' });
        };
      }
      if (canBlock) {
        document.getElementById('react-btn-block').onclick = () => {
          if (blockRoles.length === 1) {
            sfx.play('block');
            finish({ decision: 'BLOCK', role: blockRoles[0] });
          } else {
            sfx.play('click');
            renderBlockRolePicker();
          }
        };
      }
    };

    const renderBlockRolePicker = () => {
      const tray = document.getElementById('bottom-tray');
      tray.innerHTML = `
        <div class="reaction-bar-wrap">
          <div class="reaction-prompt-box text-sky-200">Choose role to claim for Block (can be challenged!):</div>
          <div class="reaction-timer-track">
            <div class="reaction-timer-fill" id="react-timer-fill"></div>
          </div>
          <div class="reaction-btn-grid">
            ${blockRoles.map(roleId => {
              const owned = localPlayer && hasAliveRole(localPlayer, roleId);
              return `
                <button class="react-btn react-block text-xs" data-block-role="${roleId}">
                  <span class="react-btn-row">${getRoleIconMini(roleId)}<span>${ROLES[roleId].name}</span></span>
                  <span class="react-btn-sub ${owned ? 'text-emerald-200' : 'text-amber-200'}">${owned ? 'You hold ✓' : 'Bluff!'}</span>
                </button>`;
            }).join('')}
            <button id="btn-block-back" class="react-btn bg-slate-700 border border-slate-500 text-xs">
              <span class="react-btn-row"><span>← Back</span></span>
            </button>
          </div>
        </div>
      `;

      syncBarFillNow();

      tray.querySelectorAll('[data-block-role]').forEach(btn => {
        btn.onclick = () => {
          sfx.play('block');
          finish({ decision: 'BLOCK', role: btn.getAttribute('data-block-role') });
        };
      });
      document.getElementById('btn-block-back').onclick = () => {
        sfx.play('click');
        renderMainButtons();
      };
    };

    renderMainButtons();
    startTimerRing(
      myId,
      durationMs,
      () => finish({ decision: 'PASS' }),
      () => document.getElementById('react-timer-fill'),
      forceTimer
    );
  });
}
