/**
 * Table animations: flying coins/cards, deck shuffle, arena shake, curved turn arrow, and countdown ring.
 */

import { settings, scaledMs } from '../config/settings.js';
import { state, getPlayer, getVisualSlot, escapeHTML } from '../state/gameState.js';
import { sfx } from '../audio/soundEngine.js';
import { getCoinSVG, getCardBackDiamondSVG } from './svgAssets.js';

function getElementCenter(el) {
  const shellRect = document.getElementById('app-shell').getBoundingClientRect();
  if (!el) return { x: shellRect.width / 2, y: shellRect.height * 0.44 };
  const r = el.getBoundingClientRect();
  return {
    x: r.left - shellRect.left + r.width / 2,
    y: r.top - shellRect.top + r.height / 2
  };
}

function getSeatAnchorEl(playerId) {
  const slot = getVisualSlot(playerId);
  if (slot === 1) return document.getElementById('seat-1-cards');
  return document.getElementById(`seat-${slot}`);
}

export function animateFlyingCoins(fromId, toId, count = 1) {
  const fx = document.getElementById('fx-layer');
  const startEl = fromId === 'center' ? document.getElementById('center-coin-pile') : getSeatAnchorEl(fromId);
  const endEl = toId === 'center' ? document.getElementById('center-coin-pile') : getSeatAnchorEl(toId);
  const start = getElementCenter(startEl);
  const end = getElementCenter(endEl);

  const flightMs = scaledMs(950);
  const staggerMs = scaledMs(180);
  const n = Math.min(Math.max(count, 1), 4);

  for (let i = 0; i < n; i++) {
    setTimeout(() => {
      sfx.play('coin');
      const el = document.createElement('div');
      el.className = 'flying-coin';
      el.innerHTML = getCoinSVG(18);
      el.style.left = `${start.x - 9}px`;
      el.style.top = `${start.y - 9}px`;
      el.style.transform = 'translate(0, 0) scale(0.9)';
      fx.appendChild(el);

      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          const dx = end.x - start.x + (Math.random() * 10 - 5);
          const dy = end.y - start.y + (Math.random() * 8 - 4);
          el.style.transform = `translate(${dx}px, ${dy}px) scale(1.08)`;
        });
      });

      setTimeout(() => {
        el.style.opacity = '0';
        setTimeout(() => el.remove(), 380);
      }, flightMs);
    }, i * staggerMs);
  }
}

export function animateFlyingCard(fromId, toId) {
  const fx = document.getElementById('fx-layer');
  const startEl = fromId === 'center' ? document.getElementById('center-deck') : getSeatAnchorEl(fromId);
  const endEl = toId === 'center' ? document.getElementById('center-deck') : getSeatAnchorEl(toId);
  const start = getElementCenter(startEl);
  const end = getElementCenter(endEl);
  const flightMs = scaledMs(900);

  sfx.play('deal');
  const el = document.createElement('div');
  el.className = 'flying-card';
  el.style.width = '32px';
  el.style.height = '46px';
  el.style.left = `${start.x - 16}px`;
  el.style.top = `${start.y - 23}px`;
  el.innerHTML = `
    <div class="mini-card-back" style="width:100%;height:100%;border-radius:6px;">
      ${getCardBackDiamondSVG(14, 18, 2)}
    </div>`;
  fx.appendChild(el);

  requestAnimationFrame(() => {
    requestAnimationFrame(() => {
      const dx = end.x - start.x;
      const dy = end.y - start.y;
      el.style.transform = `translate(${dx}px, ${dy}px) rotate(${dx >= 0 ? 12 : -12}deg)`;
    });
  });

  setTimeout(() => {
    el.style.opacity = '0';
    setTimeout(() => el.remove(), 380);
  }, flightMs);
}

let calloutToken = 0;

/**
 * Enlarge the declared action/block callout in the center of the table,
 * hold briefly so players read who did what to whom, then shrink & glide
 * smoothly into the acting player's seat badge.
 */
export function animateActionCallout({ actorId, icon = '🃏', title = '', detail = '', tone = 'neutral' }) {
  if (typeof document === 'undefined') return;
  const fx = document.getElementById('fx-layer');
  if (!fx) return;

  calloutToken += 1;
  const myToken = calloutToken;
  fx.querySelectorAll('.center-action-callout').forEach(node => node.remove());

  const feltEl = document.getElementById('felt-surface') || document.getElementById('table-stage');
  const targetEl = document.getElementById(`avatar-wrap-${actorId}`) || getSeatAnchorEl(actorId);
  const center = getElementCenter(feltEl);
  const target = getElementCenter(targetEl);

  state.calloutHiddenActorId = actorId;
  document.querySelectorAll(`[data-callout-actor="${actorId}"]`).forEach(el => {
    el.style.opacity = '0';
  });

  const popMs = scaledMs(280);
  const holdMs = scaledMs(1150);
  const shrinkMs = scaledMs(520);

  const el = document.createElement('div');
  el.className = `center-action-callout tone-${tone}`;
  el.style.left = `${center.x}px`;
  el.style.top = `${center.y}px`;
  el.style.opacity = '0';
  el.style.transform = 'translate(-50%, -50%) scale(0.72)';
  el.style.transition = `transform ${popMs}ms cubic-bezier(0.22, 1.28, 0.36, 1), opacity ${Math.round(popMs * 0.8)}ms ease`;
  el.innerHTML = `
    <div class="callout-icon">${escapeHTML(icon)}</div>
    <div class="callout-body">
      <div class="callout-title">${escapeHTML(title)}</div>
      <div class="callout-detail">${escapeHTML(detail)}</div>
    </div>
  `;
  fx.appendChild(el);

  // Step 1: Enlarge smoothly in the center of the felt
  requestAnimationFrame(() => {
    requestAnimationFrame(() => {
      if (calloutToken !== myToken) return;
      el.style.opacity = '1';
      el.style.transform = 'translate(-50%, -50%) scale(1.06)';
    });
  });

  // Step 2: Shrink and glide directly onto the acting player
  setTimeout(() => {
    if (calloutToken !== myToken) return;
    const dx = target.x - center.x;
    const dy = target.y - center.y;
    el.style.transition = `transform ${shrinkMs}ms cubic-bezier(0.4, 0, 0.2, 1), opacity ${shrinkMs}ms ease-in`;
    el.style.transform = `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px)) scale(0.26)`;
    el.style.opacity = '0.15';
  }, popMs + holdMs);

  // Step 3: Land & pop the compact pill on the player's pod
  setTimeout(() => {
    el.remove();
    if (calloutToken !== myToken) return;
    if (state.calloutHiddenActorId === actorId) {
      state.calloutHiddenActorId = null;
    }
    document.querySelectorAll(`[data-callout-actor="${actorId}"]`).forEach(pill => {
      pill.style.opacity = '1';
      pill.classList.remove('pill-land-pop');
      void pill.offsetWidth;
      pill.classList.add('pill-land-pop');
    });
  }, popMs + holdMs + shrinkMs - 40);
}

export function triggerDeckShuffleAnim() {
  const deck = document.getElementById('center-deck');
  deck.classList.remove('shuffling');
  void deck.offsetWidth;
  deck.classList.add('shuffling');
  sfx.play('deal');
}

export function triggerArenaShake() {
  const shell = document.getElementById('app-shell');
  shell.classList.remove('shake-arena');
  void shell.offsetWidth;
  shell.classList.add('shake-arena');
}

let turnArrowToken = 0;
let turnArrowRafId = null;

export function clearTurnArrow() {
  turnArrowToken += 1;
  if (turnArrowRafId) {
    cancelAnimationFrame(turnArrowRafId);
    turnArrowRafId = null;
  }
  if (typeof document === 'undefined') return;
  const layer = document.getElementById('turn-arrow-layer');
  if (layer) layer.innerHTML = '';
}

export function showTurnArrow(toPlayerId) {
  if (typeof document === 'undefined') return;
  const svg = document.getElementById('turn-arrow-svg');
  const layer = document.getElementById('turn-arrow-layer');
  if (!svg || !layer) return;

  turnArrowToken += 1;
  const myToken = turnArrowToken;
  if (turnArrowRafId) {
    cancelAnimationFrame(turnArrowRafId);
    turnArrowRafId = null;
  }

  const svgRect = svg.getBoundingClientRect();
  const w = svgRect.width || 360;
  const h = svgRect.height || 420;
  svg.setAttribute('viewBox', `0 0 ${w} ${h}`);

  const pointInSvg = el => {
    if (!el) return null;
    const r = el.getBoundingClientRect();
    if (!r.width && !r.height) return null;
    return {
      x: r.left - svgRect.left + r.width / 2,
      y: r.top - svgRect.top + r.height / 2
    };
  };

  const slot = getVisualSlot(toPlayerId);
  const hubPt =
    pointInSvg(document.getElementById('center-deck')) ||
    pointInSvg(document.getElementById('center-hub')) ||
    { x: w * 0.5, y: h * 0.52 };

  const fallbackTargets = {
    1: { x: w * 0.16, y: h + 28 },
    2: { x: w * 0.14, y: h * 0.62 },
    3: { x: w * 0.14, y: h * 0.24 },
    4: { x: w * 0.86, y: h * 0.24 },
    5: { x: w * 0.86, y: h * 0.62 }
  };

  const avatarEl = document.getElementById(`avatar-wrap-${toPlayerId}`) || getSeatAnchorEl(toPlayerId);
  const rawTarget = pointInSvg(avatarEl) || fallbackTargets[slot] || fallbackTargets[1];

  const dx = rawTarget.x - hubPt.x;
  const dy = rawTarget.y - hubPt.y;
  const dist = Math.hypot(dx, dy) || 1;
  const ux = dx / dist;
  const uy = dy / dist;

  // Start cleanly outside the center deck cards
  const startPad = Math.min(34, dist * 0.22);
  const sx = hubPt.x + ux * startPad;
  const sy = hubPt.y + uy * startPad;

  // Stop just outside the target avatar frame (clamped inside felt edge for bottom Seat 1)
  const avatarPad = Math.min(38, dist * 0.28);
  let ex = rawTarget.x - ux * avatarPad;
  let ey = rawTarget.y - uy * avatarPad;

  if (ey > h - 14 && dy > 1) {
    const clampedT = (h - 14 - hubPt.y) / dy;
    ex = hubPt.x + dx * clampedT;
    ey = h - 14;
  }
  ex = Math.max(14, Math.min(w - 14, ex));
  ey = Math.max(14, Math.min(h - 14, ey));

  const segDx = ex - sx;
  const segDy = ey - sy;
  const segLen = Math.hypot(segDx, segDy) || 1;
  const nx = -segDy / segLen;
  const ny = segDx / segLen;
  const curveSign = ux >= 0 ? 1 : -1;
  const arc = Math.min(30, segLen * 0.24) * curveSign;
  const cpx = Math.max(14, Math.min(w - 14, (sx + ex) / 2 + nx * arc));
  const cpy = Math.max(14, Math.min(h - 14, (sy + ey) / 2 + ny * arc));
  const d = `M ${sx.toFixed(1)} ${sy.toFixed(1)} Q ${cpx.toFixed(1)} ${cpy.toFixed(1)} ${ex.toFixed(1)} ${ey.toFixed(1)}`;

  const grad = document.getElementById('arrowGrad');
  if (grad) {
    grad.setAttribute('gradientUnits', 'userSpaceOnUse');
    grad.setAttribute('x1', sx.toFixed(1));
    grad.setAttribute('y1', sy.toFixed(1));
    grad.setAttribute('x2', ex.toFixed(1));
    grad.setAttribute('y2', ey.toFixed(1));
  }

  layer.innerHTML = `
    <g id="turn-arrow-group" style="opacity:0;">
      <circle class="turn-origin-dot" cx="${sx.toFixed(1)}" cy="${sy.toFixed(1)}" r="3.5" />
      <path id="turn-arrow-glow" class="turn-arrow-glow" d="${d}" />
      <path id="turn-arrow-main" class="turn-arrow-path" d="${d}" />
      <g id="turn-arrow-tip" transform="translate(${sx.toFixed(1)}, ${sy.toFixed(1)})">
        <circle class="turn-tip-orb" cx="0" cy="0" r="6" />
        <path class="turn-tip-head" d="M -9 -5.5 L 4 0 L -9 5.5 Q -6 0 -9 -5.5 Z" />
      </g>
    </g>
  `;

  const group = document.getElementById('turn-arrow-group');
  const glowPath = document.getElementById('turn-arrow-glow');
  const mainPath = document.getElementById('turn-arrow-main');
  const tipGroup = document.getElementById('turn-arrow-tip');
  const totalLen = typeof mainPath?.getTotalLength === 'function' ? mainPath.getTotalLength() : segLen;

  if (glowPath && mainPath) {
    glowPath.style.strokeDasharray = `${totalLen}`;
    glowPath.style.strokeDashoffset = `${totalLen}`;
    mainPath.style.strokeDasharray = `${totalLen}`;
    mainPath.style.strokeDashoffset = `${totalLen}`;
  }

  if (typeof requestAnimationFrame !== 'function') {
    if (group) {
      group.style.opacity = '';
      group.classList.add('turn-arrow-settled');
    }
    return;
  }

  const drawMs = scaledMs(900);
  const settleMs = 220;
  const startTime = performance.now();

  const step = now => {
    if (turnArrowToken !== myToken || !document.body.contains(group)) {
      turnArrowRafId = null;
      return;
    }

    const elapsed = now - startTime;
    const rawT = Math.min(1, elapsed / Math.max(1, drawMs));
    const ease = rawT < 0.5
      ? 4 * rawT * rawT * rawT
      : 1 - Math.pow(-2 * rawT + 2, 3) / 2;

    const drawnLen = Math.max(2, totalLen * ease);
    if (glowPath && mainPath) {
      glowPath.style.strokeDashoffset = `${totalLen - drawnLen}`;
      mainPath.style.strokeDashoffset = `${totalLen - drawnLen}`;
    }

    group.style.opacity = `${Math.min(1, rawT / 0.14).toFixed(3)}`;

    if (tipGroup && typeof mainPath?.getPointAtLength === 'function') {
      const pt = mainPath.getPointAtLength(drawnLen);
      const ahead = drawnLen < 4 ? mainPath.getPointAtLength(Math.min(totalLen, 5)) : pt;
      const back = drawnLen < 4 ? pt : mainPath.getPointAtLength(Math.max(0, drawnLen - 4));
      const angle = Math.atan2(ahead.y - back.y, ahead.x - back.x) * (180 / Math.PI);

      const postT = Math.max(0, Math.min(1, (elapsed - drawMs) / settleMs));
      const tipScale = rawT < 1
        ? 0.65 + 0.5 * ease
        : 1.15 - 0.15 * (1 - Math.pow(1 - postT, 2));

      tipGroup.setAttribute(
        'transform',
        `translate(${pt.x.toFixed(2)}, ${pt.y.toFixed(2)}) rotate(${angle.toFixed(2)}) scale(${tipScale.toFixed(3)})`
      );
    }

    if (elapsed < drawMs + settleMs) {
      turnArrowRafId = requestAnimationFrame(step);
    } else {
      turnArrowRafId = null;
      group.style.opacity = '';
      group.classList.add('turn-arrow-settled');
    }
  };

  turnArrowRafId = requestAnimationFrame(step);
}

export function stopTimer() {
  if (state.activeTimer && state.activeTimer.intervalId) {
    clearInterval(state.activeTimer.intervalId);
  }
  state.activeTimer = null;
  document.querySelectorAll('.turn-ring-svg').forEach(el => el.remove());
}

export function startTimerRing(playerId, durationMs, onExpire, barFillOrGetter = null, forceTimer = false) {
  stopTimer();
  const player = getPlayer(playerId);
  const wrap = document.getElementById(`avatar-wrap-${playerId}`);
  if (!wrap) return;

  const isTimed = player && player.id === state.mySeatId && (forceTimer || settings.timerEnabled) && durationMs > 0;
  const circumference = 2 * Math.PI * 34;

  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 76 76');
  svg.classList.add('turn-ring-svg');
  svg.innerHTML = `
    <circle class="turn-ring-bg" cx="38" cy="38" r="34"></circle>
    <circle class="turn-ring-progress" cx="38" cy="38" r="34"
      stroke-dasharray="${circumference}"
      stroke-dashoffset="0"></circle>`;
  wrap.appendChild(svg);

  const progressCircle = svg.querySelector('.turn-ring-progress');

  if (!isTimed) {
    state.activeTimer = { playerId, intervalId: null };
    return;
  }

  const startedAt = Date.now();
  const intervalId = setInterval(() => {
    const elapsed = Date.now() - startedAt;
    const frac = Math.max(0, 1 - elapsed / durationMs);
    progressCircle.style.strokeDashoffset = `${circumference * (1 - frac)}`;
    if (frac < 0.3) progressCircle.classList.add('urgent');
    const barFillEl = typeof barFillOrGetter === 'function' ? barFillOrGetter() : barFillOrGetter;
    if (barFillEl) {
      barFillEl.style.width = `${(frac * 100).toFixed(1)}%`;
      if (frac < 0.3) barFillEl.classList.add('urgent');
    }
    if (elapsed >= durationMs) {
      stopTimer();
      if (typeof onExpire === 'function') onExpire();
    }
  }, 120);

  state.activeTimer = { playerId, durationMs, startedAt, intervalId };
}
