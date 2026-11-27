/**
 * Action metadata, hints, costs, and target prompts.
 * Centralizes action rules so UI docks and turn resolution stay in sync.
 */

export const ACTION_HINTS = {
  STEAL: 'Steal +2 — Claim BANDITS (target loses up to 2 coins)',
  ASSASSINATE: 'Assassinate -3 — Claim SHADOW (pay 3 coins upfront)',
  EXCHANGE: 'Exchange — Claim MAGICIAN (draw 2, swap with deck)',
  INCOME: 'Income +1 — Safe gain of 1 coin (unblockable)',
  FOREIGN_AID: 'Foreign Aid +2 — Gain 2 coins (blocked by BARON)',
  TAX: 'Tax +3 — Claim BARON (gain 3 coins)',
  RAID: 'RAID -7 — Unblockable Coup! Mandatory at 10+ coins'
};

export const TARGET_ACTION_LABELS = {
  STEAL: 'Steal up to 2 coins from target',
  ASSASSINATE: 'Pay 3 coins to Assassinate target',
  RAID: 'Pay 7 coins for unblockable RAID'
};

export const ACTION_COSTS = {
  ASSASSINATE: 3,
  RAID: 7
};

export const MANDATORY_RAID_COINS = 10;
