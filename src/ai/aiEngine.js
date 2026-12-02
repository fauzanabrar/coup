/**
 * AI Decision Engine for the 3 AI personalities ('bluffer', 'cautious', 'analytical').
 * Pure logic functions accept `gameState` (defaulting to the live `state`)
 * so AI decisions are easy to inspect and test in isolation.
 */

import { COPIES_PER_ROLE } from '../config/roles.js';
import { state, getLivingPlayers, getAliveCards, hasAliveRole } from '../state/gameState.js';
import { getEligibleTargets } from '../game/rules.js';

const BLUFF_RATE_BY_PERSONALITY = {
  bluffer: 0.34,
  analytical: 0.2,
  cautious: 0.12
};

const BLUFF_BLOCK_BY_PERSONALITY = {
  bluffer: 0.24,
  analytical: 0.12,
  cautious: 0.06
};

/**
 * Count how many copies of `roleId` are publicly known (dead on table)
 * plus held privately by `aiPlayer`.
 */
export function countPubliclyKnownRole(aiPlayer, roleId, gameState = state) {
  let count = 0;
  gameState.players.forEach(p => {
    p.cards.forEach(c => {
      if (!c.alive && c.role === roleId) count++;
    });
  });
  aiPlayer.cards.forEach(c => {
    if (c.alive && c.role === roleId) count++;
  });
  return count;
}

/** Pick the strongest/most threatening opponent to target for an attack. */
export function aiChooseBestTarget(aiPlayer, forAction, gameState = state, rng = Math.random) {
  const pool = [...getEligibleTargets(aiPlayer.id, forAction, gameState)];
  if (pool.length === 0) return null;

  pool.sort((a, b) => {
    const scoreA = getAliveCards(a).length * 4 + a.coins + rng() * 1.6;
    const scoreB = getAliveCards(b).length * 4 + b.coins + rng() * 1.6;
    return scoreB - scoreA;
  });
  return pool[0].id;
}

/** Decide what turn action an AI player should take. */
export function aiChooseAction(ai, gameState = state, rng = Math.random) {
  if (ai.coins >= 10) {
    return { type: 'RAID', targetId: aiChooseBestTarget(ai, 'RAID', gameState, rng) };
  }
  if (ai.coins >= 7 && (rng() < 0.85 || getLivingPlayers(gameState).length === 2)) {
    return { type: 'RAID', targetId: aiChooseBestTarget(ai, 'RAID', gameState, rng) };
  }

  const hasBaron = hasAliveRole(ai, 'BARON');
  const hasShadow = hasAliveRole(ai, 'SHADOW');
  const hasBandits = hasAliveRole(ai, 'BANDITS');
  const hasMagician = hasAliveRole(ai, 'MAGICIAN');

  const bluffRate = BLUFF_RATE_BY_PERSONALITY[ai.personality] ?? 0.12;
  const stealTargets = getLivingPlayers(gameState).filter(p => p.id !== ai.id && p.coins >= 2);

  // Honest role actions
  if (ai.coins >= 3 && hasShadow && rng() < 0.72) {
    return { type: 'ASSASSINATE', targetId: aiChooseBestTarget(ai, 'ASSASSINATE', gameState, rng) };
  }
  if (hasBaron && rng() < 0.68) return { type: 'TAX' };
  if (hasBandits && stealTargets.length > 0 && rng() < 0.65) {
    return { type: 'STEAL', targetId: aiChooseBestTarget(ai, 'STEAL', gameState, rng) };
  }
  if (hasMagician && rng() < 0.38) return { type: 'EXCHANGE' };

  // Occasional bluffs (skipping roles where all copies are already accounted for)
  if (rng() < bluffRate) {
    const bluffOptions = [];
    if (countPubliclyKnownRole(ai, 'BARON', gameState) < COPIES_PER_ROLE) {
      bluffOptions.push({ type: 'TAX' });
    }
    if (stealTargets.length > 0 && countPubliclyKnownRole(ai, 'BANDITS', gameState) < COPIES_PER_ROLE) {
      bluffOptions.push({ type: 'STEAL', targetId: aiChooseBestTarget(ai, 'STEAL', gameState, rng) });
    }
    if (ai.coins >= 3 && countPubliclyKnownRole(ai, 'SHADOW', gameState) < COPIES_PER_ROLE && rng() < 0.45) {
      bluffOptions.push({ type: 'ASSASSINATE', targetId: aiChooseBestTarget(ai, 'ASSASSINATE', gameState, rng) });
    }
    if (countPubliclyKnownRole(ai, 'MAGICIAN', gameState) < COPIES_PER_ROLE && rng() < 0.5) {
      bluffOptions.push({ type: 'EXCHANGE' });
    }
    if (bluffOptions.length > 0) {
      return bluffOptions[Math.floor(rng() * bluffOptions.length)];
    }
  }

  // Safe fallback actions
  const deadBarons = gameState.players.reduce(
    (acc, p) => acc + p.cards.filter(c => !c.alive && c.role === 'BARON').length,
    0
  );
  if (rng() < (deadBarons >= 2 ? 0.65 : 0.42)) return { type: 'FOREIGN_AID' };
  return { type: 'INCOME' };
}

/** Decide whether an AI player challenges another player's claimed role. */
export function aiDecideChallenge(
  ai,
  claimedRole,
  isTargetOfAttack = false,
  isLastCardDanger = false,
  gameState = state,
  rng = Math.random
) {
  const known = countPubliclyKnownRole(ai, claimedRole, gameState);
  if (known >= COPIES_PER_ROLE) return true; // Impossible claim -> guaranteed bluff!

  let prob = 0.08;
  if (ai.personality === 'analytical') prob += 0.07;
  if (ai.personality === 'bluffer') prob += 0.04;
  if (known === COPIES_PER_ROLE - 1) prob += 0.36;
  else if (known === 1) prob += 0.14;
  if (isTargetOfAttack) prob += 0.14;
  if (isLastCardDanger) prob += 0.25;

  return rng() < Math.min(prob, 0.85);
}

/** Decide whether an AI player blocks an incoming action (returns roleId or null). */
export function aiDecideBlock(ai, allowedRoles, isFatalAttack = false, gameState = state, rng = Math.random) {
  for (const role of allowedRoles) {
    if (hasAliveRole(ai, role)) {
      const rate = isFatalAttack ? 0.98 : allowedRoles.includes('BARON') ? 0.72 : 0.88;
      if (rng() < rate) return role;
    }
  }

  // Desperation bluff block when facing fatal assassination on last card
  if (isFatalAttack && getAliveCards(ai).length === 1) {
    if (countPubliclyKnownRole(ai, 'COUNTESS', gameState) < COPIES_PER_ROLE && rng() < 0.52) {
      return 'COUNTESS';
    }
  }

  const bluffBlockChance = BLUFF_BLOCK_BY_PERSONALITY[ai.personality] ?? 0.06;
  if (rng() < bluffBlockChance) {
    const viable = allowedRoles.filter(r => countPubliclyKnownRole(ai, r, gameState) < COPIES_PER_ROLE);
    if (viable.length > 0) {
      return viable[Math.floor(rng() * viable.length)];
    }
  }
  return null;
}

/** Choose the least valuable card index to sacrifice when losing an influence. */
export function aiChooseCardToLose(ai, aliveIndices) {
  const value = {
    BARON: 5,
    SHADOW: ai.coins >= 2 ? 5.5 : 3.5,
    BANDITS: 4.5,
    COUNTESS: 3.8,
    MAGICIAN: 3.0
  };
  return [...aliveIndices].sort((a, b) => value[ai.cards[a].role] - value[ai.cards[b].role])[0];
}

/** Rank candidate cards from highest to lowest priority during Magician Exchange. */
export function aiRankExchangePool(ai, pool, rng = Math.random) {
  const value = {
    BARON: 5.5,
    SHADOW: ai.coins >= 3 ? 6.0 : 4.2,
    BANDITS: 4.8,
    COUNTESS: 4.0,
    MAGICIAN: 3.2
  };
  return [...pool].sort((a, b) => (value[b] + rng() * 0.6) - (value[a] + rng() * 0.6));
}
