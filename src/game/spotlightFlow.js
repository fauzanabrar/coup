/**
 * Spotlight Choreography:
 *   1. Challenge reveal (1300ms buildup -> 1400ms WIN stamp -> 1200ms deck swap)
 *   2. Card termination (human choice or AI choice -> flip + TERMINATED slam)
 *   3. Magician Exchange (draw 2 -> pick cards to keep -> return 2 to deck)
 */

import { ROLES } from '../config/roles.js';
import { state, shuffleArray, getAliveCards, delay, addLog } from '../state/gameState.js';
import { aiChooseCardToLose, aiRankExchangePool } from '../ai/aiEngine.js';
import { sfx } from '../audio/soundEngine.js';
import { setActionBanner } from '../ui/banner.js';
import {
  renderChallengeSpotlightView,
  renderTerminateWaitView,
  renderTerminateSlamView,
  mountSacrificePicker,
  mountExchangePicker
} from '../ui/spotlightViews.js';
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
    main: `${challenger.name} vs ${defender.name}`,
    sub: `${ROLES[claimedRole].name} (${contextLabel})`,
    tone: 'challenge'
  });
  addLog(
    `${challenger.name} CHALLENGED ${defender.name} for ${ROLES[claimedRole].name} (${contextLabel}).`,
    'challenge'
  );

  const matchingIndex = defender.cards.findIndex(c => c.alive && c.role === claimedRole);
  const hasCard = matchingIndex !== -1;

  const renderCards = (revealIdx = -1, showWinStamp = false) => {
    content.innerHTML = renderChallengeSpotlightView({
      challengerName: challenger.name,
      defenderName: defender.name,
      contextLabel,
      claimedRole,
      cards: defender.cards,
      revealIdx,
      showWinStamp
    });
  };

  overlay.classList.add('active');
  renderCards(-1, false);
  await delay(1750, matchId);

  if (hasCard) {
    sfx.play('winReveal');
    renderCards(matchingIndex, true);
    addLog(`${defender.name} proved ${ROLES[claimedRole].name}! ${challenger.name} loses the challenge.`, 'win');
    if (challenger.isHuman) state.stats.humanChallengesLost++;
    if (defender.isHuman) state.stats.humanChallengesWon++;
    await delay(1850, matchId);
    hideSpotlight();

    // Return proven card to deck, shuffle, and deal a replacement
    setActionBanner({
      icon: '🔄',
      phase: 'PROVED',
      main: `${defender.name} proved ${ROLES[claimedRole].name}`,
      sub: `${challenger.name} loses 1 card`,
      tone: 'neutral'
    });
    animateFlyingCard(defender.id, 'center');
    const oldRole = defender.cards[matchingIndex].role;
    state.deck.push(oldRole);
    state.deck = shuffleArray(state.deck);
    await delay(950, matchId);
    triggerDeckShuffleAnim();

    const newRole = state.deck.pop();
    defender.cards[matchingIndex] = { role: newRole, alive: true, revealed: defender.isHuman };
    animateFlyingCard('center', defender.id);
    renderAllSeats();
    await delay(1450, matchId);

    await terminateOneCard(challenger, `${challenger.name} loses challenge`, `Against ${defender.name}`);
    return true;
  }

  addLog(`${defender.name} was BLUFFING ${ROLES[claimedRole].name}!`, 'loss');
  if (challenger.isHuman) state.stats.humanChallengesWon++;
  if (defender.isHuman) state.stats.humanChallengesLost++;

  hideSpotlight();
  await terminateOneCard(defender, `${defender.name} caught bluffing`, `No ${ROLES[claimedRole].name}`);
  return false;
}

function promptHumanCardToTerminate(victim, headline, subline, matchId) {
  const content = document.getElementById('spotlight-content');
  return new Promise((resolve, reject) => {
    mountSacrificePicker(content, {
      headline,
      subline,
      cards: victim.cards,
      showTimer: false,
      onConfirm: idx => {
        if (state.matchId !== matchId) reject(new Error('MATCH_CANCELLED'));
        else resolve(idx);
      }
    });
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

    content.innerHTML = renderTerminateWaitView({
      headline,
      subline,
      victimName: victim.name,
      cards: victim.cards,
      revealAliveCards: victim.isHuman
    });
    await delay(1650, matchId);
  }

  // Flip the chosen card face-up and slam the TERMINATED stamp
  victim.cards[chosenIdx].alive = false;
  victim.cards[chosenIdx].revealed = true;

  sfx.play('flip');
  content.innerHTML = renderTerminateSlamView({
    headline,
    victimName: victim.name,
    lostRole: victim.cards[chosenIdx].role,
    chosenIdx,
    cards: victim.cards,
    revealAliveCards: victim.isHuman
  });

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
  await delay(1850, matchId);
  hideSpotlight();
  await delay(1450, matchId);
}

function promptHumanExchangeChoice(pool, handCount, keepCount, matchId) {
  const overlay = document.getElementById('spotlight-overlay');
  const content = document.getElementById('spotlight-content');
  overlay.classList.add('active');

  return new Promise((resolve, reject) => {
    mountExchangePicker(content, {
      pool,
      handCount,
      keepCount,
      showTimer: false,
      onConfirm: selectedSet => {
        if (state.matchId !== matchId) reject(new Error('MATCH_CANCELLED'));
        else resolve(selectedSet);
      }
    });
  });
}

/**
 * Run the Magician Exchange flow: draw 2 cards, choose cards to keep, return 2 to deck.
 */
export async function runExchangeFlow(actor) {
  const matchId = state.matchId;
  setActionBanner({
    icon: '✨',
    phase: 'EXCHANGE',
    main: `${actor.name} → Exchange`,
    sub: 'Drawing 2 cards...',
    tone: 'exchange'
  });

  const drawn = [state.deck.pop(), state.deck.pop()].filter(Boolean);
  animateFlyingCard('center', actor.id);
  await delay(420, matchId);
  animateFlyingCard('center', actor.id);
  renderAllSeats();
  await delay(1150, matchId);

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
      phase: 'EXCHANGE',
      main: `${actor.name} → Exchange`,
      sub: 'Choosing cards...',
      tone: 'exchange'
    });
    await delay(1550, matchId);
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
  await delay(420, matchId);
  animateFlyingCard(actor.id, 'center');
  await delay(750, matchId);
  triggerDeckShuffleAnim();
  renderAllSeats();
  addLog(`${actor.name} exchanged 2 cards with the center deck.`, 'action');
  await delay(1250, matchId);
}
