import test from 'node:test';
import assert from 'node:assert/strict';

import { ROLE_ORDER, COPIES_PER_ROLE } from '../src/config/roles.js';
import {
  DEFAULT_SETTINGS,
  SETTINGS_STORAGE_KEY,
  settings,
  loadSettings,
  saveSettings
} from '../src/config/settings.js';
import {
  createShuffledDeck,
  createInitialPlayers,
  getLivingPlayers,
  getAliveCards,
  hasAliveRole,
  escapeHTML
} from '../src/state/gameState.js';
import {
  getStartingCoinsForSeat,
  mustPerformRaid,
  canPerformRaid,
  canPerformAssassinate,
  getEligibleTargets,
  calculateStealAmount,
  checkVictory,
  advanceTurn
} from '../src/game/rules.js';

test('createShuffledDeck creates 15 cards with 3 copies per role', () => {
  const deck = createShuffledDeck();
  assert.equal(deck.length, ROLE_ORDER.length * COPIES_PER_ROLE);
  assert.equal(deck.length, 15);

  const counts = {};
  for (const card of deck) {
    counts[card] = (counts[card] || 0) + 1;
  }
  for (const role of ROLE_ORDER) {
    assert.equal(counts[role], COPIES_PER_ROLE);
  }
});

test('getStartingCoinsForSeat applies 2-player 1-coin rule for first player', () => {
  assert.equal(getStartingCoinsForSeat(0, 2, 0), 1);
  assert.equal(getStartingCoinsForSeat(1, 2, 0), 2);
  assert.equal(getStartingCoinsForSeat(0, 4, 0), 2);
  assert.equal(getStartingCoinsForSeat(3, 4, 0), 2);
});

test('createInitialPlayers creates 1 human and 1..4 AI opponents (2-5 players)', () => {
  const players4 = createInitialPlayers('Alice');
  assert.equal(players4.length, 4);
  assert.equal(players4[0].name, 'Alice');
  assert.equal(players4[0].isHuman, true);
  assert.deepEqual(
    players4.slice(1).map(p => p.personality),
    ['bluffer', 'cautious', 'analytical']
  );

  const players5 = createInitialPlayers('Alice', 5);
  assert.equal(players5.length, 5);
  assert.equal(players5[4].id, 5);

  const players2 = createInitialPlayers('Alice', 2);
  assert.equal(players2.length, 2);
});

test('action eligibility respects coin thresholds and mandatory Raid at 10+ coins', () => {
  assert.equal(canPerformAssassinate({ coins: 2 }), false);
  assert.equal(canPerformAssassinate({ coins: 3 }), true);
  assert.equal(canPerformAssassinate({ coins: 9 }), true);
  assert.equal(canPerformAssassinate({ coins: 10 }), false);

  assert.equal(canPerformRaid({ coins: 6 }), false);
  assert.equal(canPerformRaid({ coins: 7 }), true);

  assert.equal(mustPerformRaid({ coins: 9 }), false);
  assert.equal(mustPerformRaid({ coins: 10 }), true);
});

test('getEligibleTargets filters out eliminated players and prefers rich targets for STEAL', () => {
  const mockState = {
    players: [
      { id: 1, coins: 2, eliminated: false },
      { id: 2, coins: 0, eliminated: false },
      { id: 3, coins: 4, eliminated: false },
      { id: 4, coins: 5, eliminated: true }
    ]
  };

  const stealTargets = getEligibleTargets(1, 'STEAL', mockState);
  assert.deepEqual(stealTargets.map(p => p.id), [3]);

  const raidTargets = getEligibleTargets(1, 'RAID', mockState);
  assert.deepEqual(raidTargets.map(p => p.id), [2, 3]);
});

test('calculateStealAmount steals up to 2 coins without going negative', () => {
  assert.equal(calculateStealAmount({ coins: 0 }), 0);
  assert.equal(calculateStealAmount({ coins: 1 }), 1);
  assert.equal(calculateStealAmount({ coins: 2 }), 2);
  assert.equal(calculateStealAmount({ coins: 5 }), 2);
});

test('checkVictory detects last survivor and updates state', () => {
  const mockState = {
    matchOver: false,
    winnerId: null,
    players: [
      { id: 1, eliminated: true },
      { id: 2, eliminated: false },
      { id: 3, eliminated: true },
      { id: 4, eliminated: true }
    ]
  };

  assert.equal(checkVictory(mockState), true);
  assert.equal(mockState.matchOver, true);
  assert.equal(mockState.winnerId, 2);
});

test('player card helpers and advanceTurn work as expected', () => {
  const player = {
    id: 1,
    eliminated: false,
    cards: [
      { role: 'BARON', alive: false },
      { role: 'SHADOW', alive: true }
    ]
  };

  assert.equal(getAliveCards(player).length, 1);
  assert.equal(hasAliveRole(player, 'BARON'), false);
  assert.equal(hasAliveRole(player, 'SHADOW'), true);
  assert.equal(getLivingPlayers({ players: [player, { id: 2, eliminated: true }] }).length, 1);

  const turnState = { turnIndex: 3, turnNumber: 4, players: [{}, {}, {}, {}] };
  advanceTurn(turnState);
  assert.equal(turnState.turnIndex, 0);
  assert.equal(turnState.turnNumber, 5);
});

test('escapeHTML escapes unsafe HTML characters', () => {
  assert.equal(escapeHTML('<script>"hi"&</script>'), '&lt;script&gt;&quot;hi&quot;&amp;&lt;/script&gt;');
});

test('settings loadSettings and saveSettings persist preferences and playerName cleanly', () => {
  const mem = new Map();
  const mockStorage = {
    getItem: k => (mem.has(k) ? mem.get(k) : null),
    setItem: (k, v) => mem.set(k, String(v))
  };

  assert.deepEqual(loadSettings(mockStorage), DEFAULT_SETTINGS);

  const saved = saveSettings(
    { playerName: '  RizkyPro123456789  ', avatarId: 'SHADOW', sfx: false, timerEnabled: false, animSpeed: 'fast' },
    mockStorage
  );
  assert.equal(saved, true);

  const reloaded = loadSettings(mockStorage);
  assert.equal(reloaded.playerName, 'RizkyPro123456');
  assert.equal(reloaded.avatarId, 'SHADOW');
  assert.equal(reloaded.sfx, false);
  assert.equal(reloaded.timerEnabled, false);
  assert.equal(reloaded.animSpeed, 'fast');

  // Corrupted JSON or invalid enum safely fall back to defaults
  mockStorage.setItem(SETTINGS_STORAGE_KEY, '{bad json');
  assert.deepEqual(loadSettings(mockStorage), DEFAULT_SETTINGS);

  mockStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify({ playerName: '   ', avatarId: '<bad>', sfx: 'yes', animSpeed: 'slow' }));
  assert.deepEqual(loadSettings(mockStorage), DEFAULT_SETTINGS);
});

test('settings proxy auto-persists changes to global localStorage when available', () => {
  const prevStorage = globalThis.localStorage;
  const mem = new Map();
  globalThis.localStorage = {
    getItem: k => (mem.has(k) ? mem.get(k) : null),
    setItem: (k, v) => mem.set(k, String(v))
  };

  try {
    settings.playerName = '  Budi  ';
    settings.avatarId = 'BARON';
    settings.sfx = false;
    settings.animSpeed = 'fast';

    const stored = loadSettings();
    assert.equal(stored.playerName, 'Budi');
    assert.equal(stored.avatarId, 'BARON');
    assert.equal(stored.sfx, false);
    assert.equal(stored.animSpeed, 'fast');
  } finally {
    // Restore default in-memory values and original globalThis.localStorage
    Object.assign(settings, DEFAULT_SETTINGS);
    globalThis.localStorage = prevStorage;
  }
});
