/**
 * Spotlight Choreography:
 *   1. Challenge reveal (1300ms buildup -> 1400ms WIN stamp -> 1200ms deck swap)
 *   2. Card termination (human choice or AI choice -> flip + TERMINATED slam)
 *   3. Magician Exchange (draw 2 -> pick cards to keep -> return 2 to deck)
 */

import { ROLES } from '../config/roles.js';
import { state, shuffleArray, getAliveCards, delay, addLog, escapeHTML } from '../state/gameState.js';
import { aiChooseCardToLose, aiRankExchangePool } from '../ai/aiEngine.js';
import { sfx } from '../audio/soundEngine.js';
import { setActionBanner } from '../ui/banner.js';
import { renderRoleCardHTML, renderRoleCardBackHTML } from '../ui/cardTemplates.js';
import { animateFlyingCard, animateFlyingCoins, triggerDeckShuffleAnim, triggerArenaShake } from '../ui/animations.js';
import { renderAllSeats } from '../ui/seatRenderer.js';

export function hideSpotlight() {
  document.getElementById('spotlight-overlay').classList.remove('active');
}

/**
 * Show the challenge spotlight overlay and resolve whether `defender` holds `claimedRole`.
 * Returns `true` if the defender proved the card (challenge failed), `false` if bluffing.
 */
export async function runChallengeSpotlight(challenger, defender, claimedRole, contextLabel) {
  const matchId = state.matchId;
  const overlay = document.getElementById('spotlight-overlay');
  const content = document.getElementById('spotlight-content');

  sfx.play('challenge');
  setActionBanner({
    icon: '⚔️',
    phase: 'CHALLENGE',
    main: `${challenger.name} challenges ${defender.name}!`,
    sub: `Checking ${defender.name} for ${ROLES[claimedRole].name} (${contextLabel})`,
    tone: 'challenge'
  });
  addLog(
    `${challenger.name} CHALLENGED ${defender.name} for ${ROLES[claimedRole].name} (${contextLabel}).`,
    'challenge'
  );

  const matchingIndex = defender.cards.findIndex(c => c.alive && c.role === claimedRole);
  const hasCard = matchingIndex !== -1;

  const renderCards = (revealIdx = -1, showWinStamp = false) => {
    content.innerHTML = `
      <div class="mb-2">
        <div class="font-display text-base font-bold text-amber-300 drop-shadow">
          ${escapeHTML(challenger.name)} CHALLENGED ${escapeHTML(defender.name)}
        </div>
        <div class="text-xs font-extrabold text-slate-200 mt-0.5">
          ${escapeHTML(contextLabel)} • Claimed ${ROLES[claimedRole].name}
        </div>
        <div class="text-[11px] font-bold text-emerald-300 mt-1">
          ${escapeHTML(defender.name)} reveals a card...
        </div>
      </div>
      <div class="flex items-center justify-center gap-4 my-3">
        ${defender.cards.map((card, idx) => {
          if (!card.alive) return renderRoleCardHTML(card, 'card-lg');
          if (idx === revealIdx) {
            return `
              <div class="relative">
                ${renderRoleCardHTML(card, 'card-lg')}
                ${showWinStamp ? `<div class="win-stamp"><div class="win-stamp-text">WIN</div></div>` : ''}
              </div>`;
          }
          return renderRoleCardBackHTML('card-lg');
        }).join('')}
      </div>
    `;
  };

  overlay.classList.add('active');
  renderCards(-1, false);
  await delay(1300, matchId);

  if (hasCard) {
    sfx.play('winReveal');
    renderCards(matchingIndex, true);
    addLog(`${defender.name} proved ${ROLES[claimedRole].name}! ${challenger.name} loses the challenge.`, 'win');
    if (challenger.isHuman) state.stats.humanChallengesLost++;
    if (defender.isHuman) state.stats.humanChallengesWon++;
    await delay(1400, matchId);
    hideSpotlight();

    // Return proven card to deck, shuffle, and deal a replacement
    setActionBanner({
      icon: '🔄',
      phase: 'PROVED',
      main: `${defender.name} proved ${ROLES[claimedRole].name}`,
      sub: `Swapping card with deck • ${challenger.name} loses 1 card`,
      tone: 'neutral'
    });
    animateFlyingCard(defender.id, 'center');
    const oldRole = defender.cards[matchingIndex].role;
    state.deck.push(oldRole);
    state.deck = shuffleArray(state.deck);
    await delay(650, matchId);
    triggerDeckShuffleAnim();

    const newRole = state.deck.pop();
    defender.cards[matchingIndex] = { role: newRole, alive: true, revealed: defender.isHuman };
    animateFlyingCard('center', defender.id);
    renderAllSeats();
    await delay(1200, matchId);

    await terminateOneCard(challenger, `${challenger.name} loses the challenge`, `Failed challenge against ${defender.name}`);
    return true;
  }

  addLog(`${defender.name} was BLUFFING ${ROLES[claimedRole].name}!`, 'loss');
  if (challenger.isHuman) state.stats.humanChallengesWon++;
  if (defender.isHuman) state.stats.humanChallengesLost++;

  hideSpotlight();
  await terminateOneCard(defender, `${defender.name} caught bluffing!`, `Did not hold ${ROLES[claimedRole].name}`);
  return false;
}

function promptHumanCardToTerminate(victim, headline, subline, matchId) {
  const content = document.getElementById('spotlight-content');
  return new Promise((resolve, reject) => {
    let selected = null;
    const renderPicker = () => {
      content.innerHTML = `
        <div class="mb-2">
          <div class="font-display text-base font-bold text-rose-300 drop-shadow">${escapeHTML(headline)}</div>
          <div class="text-[11px] font-bold text-slate-300 mt-0.5">${escapeHTML(subline)}</div>
          <div class="text-xs font-extrabold text-amber-200 mt-1">Choose 1 alive card to lose</div>
        </div>
        <div class="flex items-start justify-center gap-4 my-3">
          ${victim.cards.map((card, idx) => {
            const selClass = selected === idx ? 'selectable-card' : '';
            const attrs = card.alive ? `data-sac-idx="${idx}"` : '';
            const role = ROLES[card.role];
            return `
              <div class="flex flex-col items-center gap-1.5">
                ${renderRoleCardHTML(card, `card-lg ${selClass}`, attrs)}
                <span class="text-[10px] font-bold ${card.alive ? 'text-slate-300' : 'text-slate-500'} max-w-[104px] leading-tight">
                  ${card.alive ? escapeHTML(role.shortEffect) : 'Already lost'}
                </span>
              </div>`;
          }).join('')}
        </div>
        <button id="btn-sac-confirm" class="react-btn react-pass w-44 ${selected === null ? 'opacity-50' : ''}" ${selected === null ? 'disabled' : ''}>
          Confirm Sacrifice
        </button>
      `;

      content.querySelectorAll('[data-sac-idx]').forEach(el => {
        el.onclick = () => {
          sfx.play('click');
          selected = Number(el.getAttribute('data-sac-idx'));
          renderPicker();
        };
      });
      document.getElementById('btn-sac-confirm').onclick = () => {
        if (selected === null) return;
        if (state.matchId !== matchId) reject(new Error('MATCH_CANCELLED'));
        else resolve(selected);
      };
    };
    renderPicker();
  });
}

/**
 * Force `victim` to sacrifice 1 alive influence card, playing the TERMINATED stamp animation.
 */
export async function terminateOneCard(victim, headline, subline) {
  const matchId = state.matchId;
  if (victim.eliminated) return;

  const aliveIndices = victim.cards
    .map((c, idx) => (c.alive ? idx : -1))
    .filter(idx => idx !== -1);
  if (aliveIndices.length === 0) return;

  const overlay = document.getElementById('spotlight-overlay');
  const content = document.getElementById('spotlight-content');
  overlay.classList.add('active');

  let chosenIdx = aliveIndices[0];

  if (victim.isHuman && aliveIndices.length > 1) {
    chosenIdx = await promptHumanCardToTerminate(victim, headline, subline, matchId);
  } else {
    if (!victim.isHuman && aliveIndices.length > 1) {
      chosenIdx = aiChooseCardToLose(victim, aliveIndices);
    }

    content.innerHTML = `
      <div class="mb-2">
        <div class="font-display text-base font-bold text-amber-200 drop-shadow">${escapeHTML(headline)}</div>
        <div class="text-xs font-extrabold text-slate-300 mt-0.5">${escapeHTML(subline)}</div>
        <div class="text-[11px] font-bold text-rose-300 mt-1">${escapeHTML(victim.name)} selects a card to lose...</div>
      </div>
      <div class="flex items-center justify-center gap-4 my-3">
        ${victim.cards.map(card => {
          if (!card.alive || victim.isHuman) return renderRoleCardHTML(card, 'card-lg');
          return renderRoleCardBackHTML('card-lg');
        }).join('')}
      </div>
    `;
    await delay(1300, matchId);
  }

  // Flip the chosen card face-up and slam the TERMINATED stamp
  victim.cards[chosenIdx].alive = false;
  victim.cards[chosenIdx].revealed = true;

  sfx.play('flip');
  content.innerHTML = `
    <div class="mb-2">
      <div class="font-display text-base font-bold text-rose-300 drop-shadow">${escapeHTML(headline)}</div>
      <div class="text-xs font-extrabold text-slate-200 mt-0.5">${escapeHTML(victim.name)} lost ${ROLES[victim.cards[chosenIdx].role].name}!</div>
    </div>
    <div class="flex items-center justify-center gap-4 my-3">
      ${victim.cards.map((card, idx) => {
        if (idx === chosenIdx) return renderRoleCardHTML(card, 'card-lg', '', true);
        if (!card.alive || victim.isHuman) return renderRoleCardHTML(card, 'card-lg');
        return renderRoleCardBackHTML('card-lg');
      }).join('')}
    </div>
  `;

  setTimeout(() => {
    sfx.play('slam');
    triggerArenaShake();
  }, 140);

  addLog(`${victim.name} terminated ${ROLES[victim.cards[chosenIdx].role].name}.`, 'loss');
  if (getAliveCards(victim).length === 0) {
    victim.eliminated = true;
    if (victim.coins > 0) {
      const returnedCoins = victim.coins;
      victim.coins = 0;
      animateFlyingCoins(victim.id, 'center', returnedCoins);
      addLog(`${victim.name} has been ELIMINATED (${returnedCoins} coins returned to treasury)!`, 'elim');
    } else {
      addLog(`${victim.name} has been ELIMINATED!`, 'elim');
    }
  }

  renderAllSeats();
  await delay(1400, matchId);
  hideSpotlight();
  await delay(1200, matchId);
}

function promptHumanExchangeChoice(pool, handCount, keepCount, matchId) {
  const overlay = document.getElementById('spotlight-overlay');
  const content = document.getElementById('spotlight-content');
  overlay.classList.add('active');
  const selectedSet = new Set();

  return new Promise((resolve, reject) => {
    const renderExchangeUI = () => {
      const done = selectedSet.size === keepCount;
      content.innerHTML = `
        <div class="mb-2">
          <div class="font-display text-base font-bold text-purple-300 drop-shadow">Magician Exchange</div>
          <div class="text-xs font-extrabold text-amber-200 mt-0.5">
            Choose ${keepCount} card${keepCount > 1 ? 's' : ''} to keep (${selectedSet.size}/${keepCount}) — others return to deck
          </div>
        </div>
        <div class="flex flex-wrap items-start justify-center gap-3 my-3">
          ${pool.map((roleId, idx) => {
            const isSel = selectedSet.has(idx);
            const fromHand = idx < handCount;
            const role = ROLES[roleId];
            return `
              <div class="flex flex-col items-center gap-1">
                <span class="text-[9px] font-extrabold px-1.5 py-0.5 rounded-full ${fromHand ? 'bg-slate-700 text-slate-200' : 'bg-purple-500/30 border border-purple-400/60 text-purple-200'}">
                  ${fromHand ? 'In Hand' : 'New Draw'}
                </span>
                ${renderRoleCardHTML({ role: roleId, alive: true }, isSel ? 'selectable-card' : '', `data-ex-idx="${idx}"`)}
                <span class="text-[9px] font-bold text-slate-300 max-w-[68px] leading-tight">${escapeHTML(role.shortEffect)}</span>
              </div>`;
          }).join('')}
        </div>
        <button id="btn-ex-confirm" class="react-btn react-pass w-48 ${!done ? 'opacity-50' : ''}" ${!done ? 'disabled' : ''}>
          Confirm Exchange
        </button>
      `;

      content.querySelectorAll('[data-ex-idx]').forEach(el => {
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
          renderExchangeUI();
        };
      });

      document.getElementById('btn-ex-confirm').onclick = () => {
        if (selectedSet.size !== keepCount) return;
        sfx.play('click');
        if (state.matchId !== matchId) reject(new Error('MATCH_CANCELLED'));
        else resolve(selectedSet);
      };
    };
    renderExchangeUI();
  });
}

/**
 * Run the Magician Exchange flow: draw 2 cards, choose cards to keep, return 2 to deck.
 */
export async function runExchangeFlow(actor) {
  const matchId = state.matchId;
  setActionBanner({
    icon: '✨',
    phase: 'RESOLVING',
    main: `${actor.name} → Exchange`,
    sub: 'Drawing 2 cards from center deck...',
    tone: 'exchange'
  });

  const drawn = [state.deck.pop(), state.deck.pop()].filter(Boolean);
  animateFlyingCard('center', actor.id);
  await delay(280, matchId);
  animateFlyingCard('center', actor.id);
  renderAllSeats();
  await delay(850, matchId);

  const aliveIndices = actor.cards
    .map((c, idx) => (c.alive ? idx : -1))
    .filter(idx => idx !== -1);
  const keepCount = aliveIndices.length;
  const handRoles = aliveIndices.map(i => actor.cards[i].role);
  const pool = [...handRoles, ...drawn];

  let keptRoles = [];
  let returnedRoles = [];

  if (actor.isHuman) {
    const selectedSet = await promptHumanExchangeChoice(pool, handRoles.length, keepCount, matchId);
    hideSpotlight();
    pool.forEach((roleId, idx) => {
      if (selectedSet.has(idx)) keptRoles.push(roleId);
      else returnedRoles.push(roleId);
    });
  } else {
    setActionBanner({
      icon: '✨',
      phase: 'RESOLVING',
      main: `${actor.name} → Exchange`,
      sub: 'Selecting cards to keep...',
      tone: 'exchange'
    });
    await delay(1200, matchId);
    const ranked = aiRankExchangePool(actor, pool);
    keptRoles = ranked.slice(0, keepCount);
    returnedRoles = ranked.slice(keepCount);
  }

  aliveIndices.forEach((slotIdx, i) => {
    actor.cards[slotIdx] = { role: keptRoles[i], alive: true, revealed: actor.isHuman };
  });

  returnedRoles.forEach(r => state.deck.push(r));
  state.deck = shuffleArray(state.deck);

  animateFlyingCard(actor.id, 'center');
  await delay(280, matchId);
  animateFlyingCard(actor.id, 'center');
  await delay(500, matchId);
  triggerDeckShuffleAnim();
  renderAllSeats();
  addLog(`${actor.name} exchanged 2 cards with the center deck.`, 'action');
  await delay(900, matchId);
}
