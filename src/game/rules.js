/**
 * Pure game-rule helpers for Coup.
 * All functions here operate on plain state/player objects with no DOM access,
 * making them straightforward to read and unit-test.
 */

import { ACTION_COSTS, MANDATORY_RAID_COINS } from '../config/actions.js';
import { getLivingPlayers } from '../state/gameState.js';

/** Official Coup 2-player rule: first player starts with 1 coin instead of 2. */
export function getStartingCoinsForSeat(seatIndex, playerCount, firstPlayerIndex = 0) {
  if (playerCount === 2 && seatIndex === firstPlayerIndex) return 1;
  return 2;
}

/** Check whether a player must perform a mandatory RAID (10+ coins). */
export function mustPerformRaid(player) {
  return Boolean(player) && player.coins >= MANDATORY_RAID_COINS;
}

/** Check whether a player can afford to perform a RAID (7+ coins). */
export function canPerformRaid(player) {
  return Boolean(player) && player.coins >= ACTION_COSTS.RAID;
}

/** Check whether a player can perform Assassinate (3+ coins and below mandatory Raid). */
export function canPerformAssassinate(player) {
  return Boolean(player) && player.coins >= ACTION_COSTS.ASSASSINATE && !mustPerformRaid(player);
}

/**
 * Determine which opponents are valid targets for an action.
 * For STEAL, prefers opponents with at least 1 coin if any exist.
 */
export function getEligibleTargets(actorId, actionType, gameState) {
  const opponents = getLivingPlayers(gameState).filter(p => p.id !== actorId);
  if (actionType === 'STEAL') {
    const withCoins = opponents.filter(p => p.coins > 0);
    if (withCoins.length > 0) return withCoins;
  }
  return opponents;
}

/** Compute how many coins can actually be stolen from a target (max 2). */
export function calculateStealAmount(target) {
  if (!target || target.coins <= 0) return 0;
  return Math.min(2, target.coins);
}

/**
 * Check if 1 or fewer players remain alive.
 * Mutates `gameState.matchOver` and `gameState.winnerId` when the match ends.
 */
export function checkVictory(gameState) {
  const alive = getLivingPlayers(gameState);
  if (alive.length <= 1) {
    gameState.matchOver = true;
    gameState.winnerId = alive.length === 1 ? alive[0].id : null;
    return true;
  }
  return false;
}

/** Advance `turnIndex` to the next non-eliminated player and increment `turnNumber`. */
export function advanceTurn(gameState) {
  gameState.turnIndex = (gameState.turnIndex + 1) % gameState.players.length;
  gameState.turnNumber += 1;
}
