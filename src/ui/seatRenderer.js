/**
 * Renders player pods (rotated around the local viewer's seat), status badges, coin bumps, emotes & quick chat.
 */

import { state, uiFlow, getPlayer, getVisualSlot, escapeHTML } from '../state/gameState.js';
import { sfx } from '../audio/soundEngine.js';
import { getPlayerAvatarSVG, getCoinSVG, getCrosshairSVG } from './svgAssets.js';
import { renderRoleCardHTML, renderRoleCardBackHTML, renderMiniCardHTML } from './cardTemplates.js';
import { openCardInspector } from './cardInspector.js';

function renderPodBadgeHTML(playerId) {
  const badge = state.podBadges[playerId];
  const act = state.turnAction && state.turnAction.actorId === playerId ? state.turnAction : null;
  if (!badge && !act) return '';
  const hideForCallout = state.calloutHiddenActorId === playerId;
  const hideActionAttr = hideForCallout && !badge ? `data-callout-actor="${playerId}" style="opacity:0;"` : `data-callout-actor="${playerId}"`;
  const hideBlockAttr = hideForCallout && badge?.type === 'block' ? `data-callout-actor="${playerId}" style="opacity:0;"` : '';
  return `
    <div class="pod-badge-anchor">
      ${act ? `<div class="turn-action-pill tone-${escapeHTML(act.tone || 'neutral')}" ${hideActionAttr}>${escapeHTML(act.text)}</div>` : ''}
      ${badge ? `<div class="pod-status-badge b-${badge.type}" ${hideBlockAttr}>${escapeHTML(badge.text)}</div>` : ''}
    </div>`;
}

function preserveActiveTimerRing() {
  if (!state.activeTimer) return;
  const pid = state.activeTimer.playerId;
  const wrap = document.getElementById(`avatar-wrap-${pid}`);
  if (!wrap || wrap.querySelector('.turn-ring-svg')) return;

  const remaining = state.activeTimer.durationMs
    ? Math.max(0, state.activeTimer.durationMs - (Date.now() - state.activeTimer.startedAt))
    : 0;
  const circumference = 2 * Math.PI * 34;
  const frac = state.activeTimer.durationMs ? remaining / state.activeTimer.durationMs : 1;

  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 76 76');
  svg.classList.add('turn-ring-svg');
  svg.innerHTML = `
    <circle class="turn-ring-bg" cx="38" cy="38" r="34"></circle>
    <circle class="turn-ring-progress ${frac < 0.3 ? 'urgent' : ''}" cx="38" cy="38" r="34"
      stroke-dasharray="${circumference}"
      stroke-dashoffset="${circumference * (1 - frac)}"></circle>`;
  wrap.appendChild(svg);
}

function getSeatStatusFlags(p, { isActive, isTargeted, showWinnerFace }) {
  const isOut = state.mode === 'online' && Boolean(p.isOut);
  const isDisconnected = state.mode === 'online' && !isOut && p.isHuman && p.connected === false;
  const statusClass = p.eliminated
    ? 'seat-eliminated'
    : isOut
      ? 'seat-out'
      : isDisconnected
        ? 'seat-disconnected'
        : '';
  return { isActive, isTargeted, showWinnerFace, isOut, isDisconnected, statusClass };
}

function renderAvatarWrapHTML(p, { extraClass = '', borderStyle = '', isActive, isTargeted, showWinnerFace, isOut, isDisconnected }) {
  return `
    <div class="avatar-wrap ${extraClass}" id="avatar-wrap-${p.id}"${borderStyle ? ` style="${borderStyle}"` : ''}>
      <div class="seat-badge">${p.id}</div>
      <div class="avatar-frame">${getPlayerAvatarSVG(p.avatarId || p.id)}</div>
      ${isActive ? '<span class="turn-tag">TURN</span>' : ''}
      ${isTargeted ? `<div class="crosshair-overlay">${getCrosshairSVG()}</div>` : ''}
      ${!p.eliminated && !showWinnerFace && isOut ? '<div class="out-badge-overlay"><span class="out-badge-text">OUT</span></div>' : ''}
      ${!p.eliminated && !showWinnerFace && isDisconnected ? '<div class="offline-badge-overlay"><span class="offline-badge-text">OFFLINE</span></div>' : ''}
      ${p.eliminated ? '<div class="lose-badge-overlay"><span class="lose-badge-text">LOSE</span></div>' : ''}
      ${(p.eliminated || showWinnerFace) && isOut ? '<span class="out-corner-tag">OUT</span>' : ''}
      ${showWinnerFace ? '<div class="lose-badge-overlay"><span class="win-badge-avatar">WIN</span></div>' : ''}
    </div>
  `;
}

export function renderAllSeats(revealAllWinners = false) {
  const deckCount = state.deckCount !== null ? state.deckCount : state.deck.length;
  document.getElementById('deck-count').textContent = deckCount;
  document.getElementById('turn-pill-text').textContent = `• T${state.turnNumber}`;

  const matchLabelEl = document.getElementById('match-mode-label');
  if (matchLabelEl) {
    matchLabelEl.textContent = state.mode === 'online' && state.roomCode
      ? `Room ${state.roomCode}`
      : 'Solo';
  }

  const targetCtx = uiFlow.targetSelectionCtx;
  const mySeatId = state.mySeatId || 1;
  const usedSlots = new Set([1]);

  // Render opponent seats into rotated visual slots (2, 3, 4, 5)
  state.players
    .filter(p => p.id !== mySeatId)
    .forEach(p => {
      const slot = getVisualSlot(p.id);
      usedSlots.add(slot);
      const seatEl = document.getElementById(`seat-${slot}`);
      if (!seatEl) return;

      seatEl.style.display = '';
      const isSelectable = targetCtx && targetCtx.eligibleIds.includes(p.id);
      const isSelected = targetCtx && targetCtx.selectedId === p.id;
      const flags = getSeatStatusFlags(p, {
        isActive: !state.matchOver && state.players[state.turnIndex]?.id === p.id,
        isTargeted: state.targetMark && state.targetMark.playerId === p.id,
        showWinnerFace: revealAllWinners && state.winnerId === p.id
      });

      seatEl.className = `ai-seat ${flags.statusClass} ${flags.isActive ? 'active-pulse' : ''} ${isSelectable ? 'selectable' : ''}`;

      const avatarBorderStyle = isSelected
        ? 'box-shadow:0 0 0 3.5px #4ade80, 0 0 18px #4ade80;'
        : isSelectable
          ? 'box-shadow:0 0 0 2.5px #facc15;'
          : '';

      const dotStyle = p.eliminated
        ? 'background:#64748b;box-shadow:none;'
        : flags.isOut
          ? 'background:#ef4444;box-shadow:0 0 5px #ef4444;'
          : flags.isDisconnected
            ? 'background:#f59e0b;box-shadow:0 0 5px #f59e0b;'
            : '';

      const displayName = `${flags.isOut ? '🤖 ' : ''}${escapeHTML(p.name)}`;

      seatEl.innerHTML = `
        ${flags.isTargeted ? `<div class="target-tag-anchor"><span class="target-tag">${escapeHTML(state.targetMark.label)}</span></div>` : ''}
        <div class="seat-name-row">
          <span class="online-dot" style="${dotStyle}"></span>
          <span class="seat-name">${displayName}</span>
        </div>
        ${renderAvatarWrapHTML(p, { borderStyle: avatarBorderStyle, ...flags })}
        <div class="ai-cards-row">
          ${p.cards.map(c => renderMiniCardHTML(c, flags.showWinnerFace)).join('')}
        </div>
        <div class="coin-badge-row">
          ${getCoinSVG(12)}
          <span class="coin-count" id="coins-${p.id}">${p.coins}</span>
        </div>
        ${isSelectable ? `<div class="select-label">${isSelected ? 'Selected ✓' : 'Select'}</div>` : ''}
        ${renderPodBadgeHTML(p.id)}
      `;

      seatEl.onclick = isSelectable && uiFlow.onSelectTarget ? () => uiFlow.onSelectTarget(p.id) : null;
    });

  // Hide empty opponent slots (for 2, 3, or 4-player tables)
  [2, 3, 4, 5].forEach(slot => {
    if (!usedSlots.has(slot)) {
      const seatEl = document.getElementById(`seat-${slot}`);
      if (seatEl) {
        seatEl.innerHTML = '';
        seatEl.onclick = null;
        seatEl.style.display = 'none';
      }
    }
  });

  // Render Local Player (always bottom HUD)
  const localPlayer = getPlayer(mySeatId);
  if (localPlayer) {
    const flags = getSeatStatusFlags(localPlayer, {
      isActive: !state.matchOver && state.players[state.turnIndex]?.id === localPlayer.id,
      isTargeted: state.targetMark && state.targetMark.playerId === localPlayer.id,
      showWinnerFace: revealAllWinners && state.winnerId === localPlayer.id
    });

    const profileEl = document.getElementById('seat-1-profile');
    profileEl.className = `human-profile-col ${flags.statusClass} ${flags.isActive ? 'active-pulse' : ''}`;
    profileEl.innerHTML = `
      ${flags.isTargeted ? `<div class="target-tag-anchor"><span class="target-tag">${escapeHTML(state.targetMark.label)}</span></div>` : ''}
      ${renderAvatarWrapHTML(localPlayer, { extraClass: 'human-avatar-wrap', ...flags })}
      <div class="seat-name-row mt-1">
        <span class="seat-name">${escapeHTML(localPlayer.name)}</span>
      </div>
      <div class="coin-badge-row">
        ${getCoinSVG(13)}
        <span class="coin-count" id="coins-${localPlayer.id}">${localPlayer.coins}</span>
      </div>
      ${renderPodBadgeHTML(localPlayer.id)}
    `;

    const cardsEl = document.getElementById('seat-1-cards');
    cardsEl.innerHTML = localPlayer.cards.map(card => {
      if (!card.revealed || !card.role) return renderRoleCardBackHTML();
      return renderRoleCardHTML(card, '', `data-inspect-role="${card.role}"`);
    }).join('');
  }

  // Attach card inspector clicks
  document.querySelectorAll('[data-inspect-role]').forEach(el => {
    el.addEventListener('click', e => {
      if (uiFlow.targetSelectionCtx) return;
      e.stopPropagation();
      openCardInspector(el.getAttribute('data-inspect-role'));
    });
  });

  preserveActiveTimerRing();
}

export function bumpCoinCounter(playerId) {
  const el = document.getElementById(`coins-${playerId}`);
  if (el) {
    el.classList.remove('bump');
    void el.offsetWidth;
    el.classList.add('bump');
  }
}

export function setPodBadge(playerId, type, text) {
  state.podBadges[playerId] = { type, text };
  renderAllSeats();
}

export function clearPodBadges() {
  state.podBadges = {};
  state.turnAction = null;
  state.calloutHiddenActorId = null;
  state.targetMark = null;
  renderAllSeats();
}

export function showEmoteOnPlayer(playerId, emoji) {
  const wrap = document.getElementById(`avatar-wrap-${playerId}`);
  if (!wrap) return;
  const anchor = document.createElement('div');
  anchor.className = 'floating-emote-wrap';
  anchor.innerHTML = `<div class="floating-emote">${escapeHTML(emoji)}</div>`;
  wrap.appendChild(anchor);
  sfx.play('pass');
  setTimeout(() => anchor.remove(), 2850);
}

export function showQuickChatOnPlayer(playerId, msg) {
  sfx.play('click');
  const prev = state.podBadges[playerId];
  state.podBadges[playerId] = { type: 'chat', text: msg };
  renderAllSeats();
  setTimeout(() => {
    if (state.podBadges[playerId]?.text === msg) {
      if (prev) state.podBadges[playerId] = prev;
      else delete state.podBadges[playerId];
      renderAllSeats();
    }
  }, 3400);
}
