/**
 * Character role definitions for Coup.
 * Edit this file to tweak role labels, colors, or rules descriptions.
 */

export const ROLES = {
  BARON: {
    id: 'BARON',
    name: 'BARON',
    icon: '🎩',
    color: '#2b6cb0',
    actionName: 'Tax +3',
    blockName: 'Blocks Foreign Aid',
    shortEffect: 'Tax +3 • Blk Aid',
    targetText: 'Treasury',
    desc: 'Take 3 coins from the treasury. Can block any player from taking Foreign Aid.'
  },
  SHADOW: {
    id: 'SHADOW',
    name: 'SHADOW',
    icon: '🗡️',
    color: '#1f7a4c',
    actionName: 'Assassinate -3',
    blockName: 'No Block',
    shortEffect: 'Kill -3 • No Block',
    targetText: 'Target player',
    desc: 'Pay 3 coins to assassinate a target player, forcing them to lose 1 card. Refunded if challenged & caught bluffing; lost if blocked.'
  },
  MAGICIAN: {
    id: 'MAGICIAN',
    name: 'MAGICIAN',
    icon: '✨',
    color: '#8b3ab8',
    actionName: 'Exchange (2 cards)',
    blockName: 'Blocks Steal',
    shortEffect: 'Swap 2 • Blk Steal',
    targetText: 'Center deck',
    desc: 'Draw 2 cards from the deck, choose which to keep, and return 2 to the deck. Blocks Steal.'
  },
  BANDITS: {
    id: 'BANDITS',
    name: 'BANDITS',
    icon: '🎭',
    color: '#c53030',
    actionName: 'Steal +2',
    blockName: 'Blocks Steal',
    shortEffect: 'Steal +2 • Blk Steal',
    targetText: 'Target player',
    desc: 'Steal up to 2 coins from another player. Can also block another player from stealing from you.'
  },
  COUNTESS: {
    id: 'COUNTESS',
    name: 'COUNTESS',
    icon: '👑',
    color: '#d53f6e',
    actionName: 'No Action',
    blockName: 'Blocks Assassinate',
    shortEffect: 'Defense • Blk Kill',
    targetText: 'Self defense',
    desc: 'Regal protector. Has no turn action, but blocks any Assassinate attempt against you.'
  }
};

/** Display order used in Rules Guide and Card Inspector switcher. */
export const ROLE_ORDER = ['BARON', 'SHADOW', 'MAGICIAN', 'BANDITS', 'COUNTESS'];

/** Official Coup deck: 3 copies of each role (15 cards total). */
export const COPIES_PER_ROLE = 3;
