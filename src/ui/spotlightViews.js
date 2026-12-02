/**
 * Shared Spotlight Overlay View Renderers & Pickers (Challenge, Terminate, Magician Exchange).
 * Used by both Solo (`spotlightFlow.js`) and Online (`multiplayerClient.js`) so spotlight HTML
 * is never duplicated across two files.
 */

import { ROLES } from '../config/roles.js';
import { escapeHTML } from '../state/gameState.js';
import { sfx } from '../audio/soundEngine.js';
import { renderRoleCardHTML, renderRoleCardBackHTML } from './cardTemplates.js';

/** Render the Challenge reveal spotlight (builds anticipation, then stamps WIN on proof). */
export function renderChallengeSpotlightView({
  challengerName,
  defenderName,
  contextLabel,
  claimedRole,
  cards,
  revealIdx = -1,
  showWinStamp = false
}) {
  const roleName = ROLES[claimedRole]?.name || claimedRole;
  return `
    <div class="mb-2">
      <div class="font-display text-base font-bold text-amber-300 drop-shadow">
        ${escapeHTML(challengerName)} CHALLENGED ${escapeHTML(defenderName)}
      </div>
      <div class="text-xs font-extrabold text-slate-200 mt-0.5">
        ${escapeHTML(contextLabel)} • Claimed ${escapeHTML(roleName)}
      </div>
    </div>
    <div class="flex items-center justify-center gap-4 my-3">
      ${cards.map((card, idx) => {
        if (!card.alive && card.role) return renderRoleCardHTML(card, 'card-lg');
        if (idx === revealIdx && card.role) {
          return `
            <div class="relative">
              ${renderRoleCardHTML({ ...card, alive: true }, 'card-lg')}
              ${showWinStamp ? `<div class="win-stamp"><div class="win-stamp-text">WIN</div></div>` : ''}
            </div>`;
        }
        return renderRoleCardBackHTML('card-lg');
      }).join('')}
    </div>
  `;
}

/** Render waiting state while a player chooses a card to sacrifice. */
export function renderTerminateWaitView({ headline, subline = '', victimName, cards, revealAliveCards = false }) {
  return `
    <div class="mb-2">
      <div class="font-display text-base font-bold text-amber-200 drop-shadow">${escapeHTML(headline)}</div>
      ${subline ? `<div class="text-xs font-extrabold text-slate-300 mt-0.5">${escapeHTML(subline)}</div>` : ''}
      <div class="text-[11px] font-bold text-rose-300 mt-1">${escapeHTML(victimName)} choosing...</div>
    </div>
    <div class="flex items-center justify-center gap-4 my-3">
      ${cards.map(card => {
        if ((!card.alive || revealAliveCards) && card.role) return renderRoleCardHTML(card, 'card-lg');
        return renderRoleCardBackHTML('card-lg');
      }).join('')}
    </div>
  `;
}

/** Render flipped sacrificed card with the TERMINATED slam stamp. */
export function renderTerminateSlamView({ headline, victimName, lostRole, chosenIdx, cards, revealAliveCards = false }) {
  const roleName = ROLES[lostRole]?.name || lostRole;
  return `
    <div class="mb-2">
      <div class="font-display text-base font-bold text-rose-300 drop-shadow">${escapeHTML(headline)}</div>
      <div class="text-xs font-extrabold text-slate-200 mt-0.5">${escapeHTML(victimName)} lost ${escapeHTML(roleName)}!</div>
    </div>
    <div class="flex items-center justify-center gap-4 my-3">
      ${cards.map((card, idx) => {
        if (idx === chosenIdx && card.role) return renderRoleCardHTML({ ...card, alive: false }, 'card-lg', '', true);
        if ((!card.alive || revealAliveCards) && card.role) return renderRoleCardHTML(card, 'card-lg');
        return renderRoleCardBackHTML('card-lg');
      }).join('')}
    </div>
  `;
}

/**
 * Mount interactive card-sacrifice picker inside `#spotlight-content`.
 * Returns the timer bar element getter ID (`spotlight-timer-fill` when `showTimer` is true).
 */
export function mountSacrificePicker(contentEl, { headline, subline = '', cards, showTimer = false, onConfirm }) {
  let selected = null;

  const render = () => {
    contentEl.innerHTML = `
      <div class="mb-2">
        <div class="font-display text-base font-bold text-rose-300 drop-shadow">${escapeHTML(headline)}</div>
        ${subline ? `<div class="text-[11px] font-bold text-slate-300 mt-0.5">${escapeHTML(subline)}</div>` : ''}
        <div class="text-xs font-extrabold text-amber-200 mt-1">Choose 1 card to lose</div>
        ${showTimer ? `
          <div class="reaction-timer-track mt-2 max-w-[240px] mx-auto">
            <div class="reaction-timer-fill" id="spotlight-timer-fill"></div>
          </div>` : ''}
      </div>
      <div class="flex items-start justify-center gap-4 my-3">
        ${cards.map((card, idx) => {
          const selClass = selected === idx ? 'selectable-card' : '';
          const attrs = card.alive ? `data-sac-idx="${idx}"` : '';
          const role = ROLES[card.role];
          return `
            <div class="flex flex-col items-center gap-1.5">
              ${renderRoleCardHTML(card, `card-lg ${selClass}`, attrs)}
              <span class="text-[10px] font-bold ${card.alive ? 'text-slate-300' : 'text-slate-500'} max-w-[104px] leading-tight">
                ${card.alive ? escapeHTML(role.shortEffect) : 'Lost'}
              </span>
            </div>`;
        }).join('')}
      </div>
      <button id="btn-sac-confirm" class="react-btn react-pass w-44 ${selected === null ? 'opacity-50' : ''}" ${selected === null ? 'disabled' : ''}>
        Confirm
      </button>
    `;

    contentEl.querySelectorAll('[data-sac-idx]').forEach(el => {
      el.onclick = () => {
        sfx.play('click');
        selected = Number(el.getAttribute('data-sac-idx'));
        render();
      };
    });

    document.getElementById('btn-sac-confirm').onclick = () => {
      if (selected === null) return;
      sfx.play('click');
      onConfirm(selected);
    };
  };

  render();
}

/**
 * Mount interactive Magician Exchange card picker inside `#spotlight-content`.
 */
export function mountExchangePicker(contentEl, { pool, handCount, keepCount, showTimer = false, onConfirm }) {
  const selectedSet = new Set();

  const render = () => {
    const done = selectedSet.size === keepCount;
    contentEl.innerHTML = `
      <div class="mb-2">
        <div class="font-display text-base font-bold text-purple-300 drop-shadow">Magician Exchange</div>
        <div class="text-xs font-extrabold text-amber-200 mt-0.5">
          Keep ${keepCount} card${keepCount > 1 ? 's' : ''} (${selectedSet.size}/${keepCount})
        </div>
        ${showTimer ? `
          <div class="reaction-timer-track mt-2 max-w-[240px] mx-auto">
            <div class="reaction-timer-fill" id="spotlight-timer-fill"></div>
          </div>` : ''}
      </div>
      <div class="flex flex-wrap items-start justify-center gap-3 my-3">
        ${pool.map((roleId, idx) => {
          const isSel = selectedSet.has(idx);
          const fromHand = idx < handCount;
          const role = ROLES[roleId];
          return `
            <div class="flex flex-col items-center gap-1">
              <span class="text-[9px] font-extrabold px-1.5 py-0.5 rounded-full ${fromHand ? 'bg-slate-700 text-slate-200' : 'bg-purple-500/30 border border-purple-400/60 text-purple-200'}">
                ${fromHand ? 'Hand' : 'Drawn'}
              </span>
              ${renderRoleCardHTML({ role: roleId, alive: true }, isSel ? 'selectable-card' : '', `data-ex-idx="${idx}"`)}
              <span class="text-[9px] font-bold text-slate-300 max-w-[68px] leading-tight">${escapeHTML(role.shortEffect)}</span>
            </div>`;
        }).join('')}
      </div>
      <button id="btn-ex-confirm" class="react-btn react-pass w-48 ${!done ? 'opacity-50' : ''}" ${!done ? 'disabled' : ''}>
        Confirm
      </button>
    `;

    contentEl.querySelectorAll('[data-ex-idx]').forEach(el => {
      el.onclick = () => {
        sfx.play('click');
        const idx = Number(el.getAttribute('data-ex-idx'));
        if (selectedSet.has(idx)) {
          selectedSet.delete(idx);
        } else {
          if (selectedSet.size >= keepCount) {
            const first = selectedSet.values().next().value;
            selectedSet.delete(first);
          }
          selectedSet.add(idx);
        }
        render();
      };
    });

    document.getElementById('btn-ex-confirm').onclick = () => {
      if (selectedSet.size !== keepCount) return;
      sfx.play('click');
      onConfirm(selectedSet);
    };
  };

  render();
}
