/**
 * Action metadata, hints, costs, and target prompts.
 * Centralizes action rules so UI docks and turn resolution stay in sync.
 */

export const ACTION_HINTS = {
  STEAL: 'Steal +2 • Claims Bandits (Blk: Bandits/Magician)',
  ASSASSINATE: 'Kill -3 • Claims Shadow (Blk: Countess)',
  EXCHANGE: 'Swap 2 • Claims Magician',
  INCOME: 'Income +1 • Safe',
  FOREIGN_AID: 'Aid +2 • Baron blocks',
  TAX: 'Tax +3 • Claims Baron',
  RAID: 'RAID -7 • Unblockable (Mandatory at 10+ 🪙)'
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
  STEAL: 'Steal +2 (Bandits)',
  ASSASSINATE: 'Assassinate -3 (Shadow)',
  RAID: 'RAID -7 (Unblockable)'
};

export const ACTION_COSTS = {
  ASSASSINATE: 3,
  RAID: 7
};

export const MANDATORY_RAID_COINS = 10;
