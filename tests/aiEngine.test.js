import test from 'node:test';
import assert from 'node:assert/strict';

import {
  countPubliclyKnownRole,
  aiChooseBestTarget,
  aiChooseAction,
  aiDecideChallenge,
  aiDecideBlock,
  aiChooseCardToLose,
  aiRankExchangePool
} from '../src/ai/aiEngine.js';

function makeMockState() {
  return {
    players: [
      {
        id: 1,
        name: 'Human',
        isHuman: true,
        personality: 'human',
        coins: 4,
        eliminated: false,
        cards: [
          { role: 'BARON', alive: false },
          { role: 'COUNTESS', alive: true }
        ]
      },
      {
        id: 2,
        name: 'Bot 2',
        isHuman: false,
        personality: 'bluffer',
        coins: 2,
        eliminated: false,
        cards: [
          { role: 'BARON', alive: true },
          { role: 'SHADOW', alive: true }
        ]
      },
      {
        id: 3,
        name: 'Bot 3',
        isHuman: false,
        personality: 'cautious',
        coins: 1,
        eliminated: false,
        cards: [
          { role: 'BARON', alive: false },
          { role: 'BARON', alive: false }
        ]
      }
    ]
  };
}

test('countPubliclyKnownRole sums dead table cards plus AI alive cards', () => {
  const mockState = makeMockState();
  const bot2 = mockState.players[1];
  // 1 dead BARON on player 1 + 2 dead BARON on player 3 + 1 alive BARON held by bot2 = 4
  assert.equal(countPubliclyKnownRole(bot2, 'BARON', mockState), 4);
  assert.equal(countPubliclyKnownRole(bot2, 'SHADOW', mockState), 1);
});

test('aiDecideChallenge always challenges an impossible claim (all copies known)', () => {
  const mockState = makeMockState();
  const bot2 = mockState.players[1];
  // Never random-challenges with rng = () => 0.99, unless mathematically impossible (all 3+ copies known)
  assert.equal(aiDecideChallenge(bot2, 'BARON', false, false, mockState, () => 0.99), true);
  assert.equal(aiDecideChallenge(bot2, 'MAGICIAN', false, false, mockState, () => 0.99), false);
});

test('aiChooseAction forces RAID at 10+ coins and targets strongest opponent', () => {
  const mockState = makeMockState();
  mockState.players[1].coins = 10;
  mockState.players[2].eliminated = true;

  const action = aiChooseAction(mockState.players[1], mockState, () => 0.5);
  assert.deepEqual(action, { type: 'RAID', targetId: 1 });
});

test('aiChooseBestTarget picks opponent with more alive cards and coins', () => {
  const mockState = {
    players: [
      { id: 1, coins: 1, eliminated: false, cards: [{ role: 'BARON', alive: true }] },
      { id: 2, coins: 0, eliminated: false, cards: [{ role: 'BARON', alive: true }] },
      { id: 3, coins: 6, eliminated: false, cards: [{ role: 'BARON', alive: true }, { role: 'SHADOW', alive: true }] }
    ]
  };

  assert.equal(aiChooseBestTarget(mockState.players[0], 'RAID', mockState, () => 0), 3);
});

test('aiDecideBlock blocks with held matching role when rng allows', () => {
  const mockState = makeMockState();
  const bot2 = mockState.players[1]; // holds BARON
  assert.equal(aiDecideBlock(bot2, ['BARON'], false, mockState, () => 0.1), 'BARON');
  assert.equal(aiDecideBlock(bot2, ['COUNTESS'], false, mockState, () => 0.99), null);
});

test('aiChooseCardToLose sacrifices least valuable card first', () => {
  const ai = {
    coins: 0,
    cards: [
      { role: 'BARON', alive: true },
      { role: 'MAGICIAN', alive: true }
    ]
  };
  assert.equal(aiChooseCardToLose(ai, [0, 1]), 1);
});

test('aiRankExchangePool returns all pool cards sorted with top priority first', () => {
  const ai = { coins: 4 };
  const ranked = aiRankExchangePool(ai, ['MAGICIAN', 'SHADOW', 'COUNTESS'], () => 0);
  assert.equal(ranked.length, 3);
  assert.equal(ranked[0], 'SHADOW');
  assert.equal(ranked[2], 'MAGICIAN');
});
