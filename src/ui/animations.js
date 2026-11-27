/**
 * Table animations: flying coins/cards, deck shuffle, arena shake, curved turn arrow, and countdown ring.
 */

import { settings, scaledMs } from '../config/settings.js';
import { state, getPlayer, getVisualSlot } from '../state/gameState.js';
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

  const flightMs = scaledMs(850);
  const staggerMs = scaledMs(140);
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
        setTimeout(() => el.remove(), 260);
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
  const flightMs = scaledMs(750);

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
    setTimeout(() => el.remove(), 260);
  }, flightMs);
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

export function showTurnArrow(toPlayerId) {
  const layer = document.getElementById('turn-arrow-layer');
  const slot = getVisualSlot(toPlayerId);
  const paths = {
    1: 'M 210 295 Q 185 352 155 402',
    2: 'M 155 255 Q 112 252 84 240',
    3: 'M 145 170 Q 110 135 84 102',
    4: 'M 215 170 Q 250 135 276 102'
  };
  const d = paths[slot] || paths[1];
  layer.innerHTML = `<path class="turn-arrow-path" d="${d}" marker-end="url(#arrowHead)" />`;
}

export function stopTimer() {
  if (state.activeTimer && state.activeTimer.intervalId) {
    clearInterval(state.activeTimer.intervalId);
  }
  state.activeTimer = null;
  document.querySelectorAll('.turn-ring-svg').forEach(el => el.remove());
}

export function startTimerRing(playerId, durationMs, onExpire, barFillEl = null) {
  stopTimer();
  const player = getPlayer(playerId);
  const wrap = document.getElementById(`avatar-wrap-${playerId}`);
  if (!wrap) return;

  const isTimed = player && player.id === state.mySeatId && settings.timerEnabled && durationMs > 0;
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
