/**
 * Action metadata, hints, costs, and target prompts.
 * Centralizes action rules so UI docks and turn resolution stay in sync.
 */

export const ACTION_HINTS = {
  STEAL: 'Steal +2 — Claim BANDITS (target loses up to 2 coins; blocked by BANDITS/MAGICIAN)',
  ASSASSINATE: 'Assassinate -3 — Claim SHADOW (target loses 1 card; blocked by COUNTESS)',
  EXCHANGE: 'Exchange — Claim MAGICIAN (draw 2 cards, keep yours, return 2)',
  INCOME: 'Income +1 — Safe gain of 1 coin (cannot be blocked or challenged)',
  FOREIGN_AID: 'Foreign Aid +2 — Gain 2 coins (anyone claiming BARON can block)',
  TAX: 'Tax +3 — Claim BARON (gain 3 coins; cannot be blocked)',
  RAID: 'RAID -7 — Unblockable Coup! Target loses 1 card. Mandatory at 10+ coins'
};

export const ACTION_LABELS = {
  INCOME: 'Income +1',
  FOREIGN_AID: 'Foreign Aid +2',
  TAX: 'Tax +3',
  EXCHANGE: 'Exchange',
  STEAL: 'Steal +2',
  ASSASSINATE: 'Assassinate -3',
  RAID: 'RAID -7'
};

export const TARGET_ACTION_LABELS = {
  STEAL: 'Steal up to 2 coins (Claims BANDITS)',
  ASSASSINATE: 'Pay 3 coins to Assassinate (Claims SHADOW)',
  RAID: 'Pay 7 coins for unblockable RAID'
};

export const ACTION_COSTS = {
  ASSASSINATE: 3,
  RAID: 7
};

export const MANDATORY_RAID_COINS = 10;
