/**
 * Core Coup Match Controller:
 * Handles match setup, dealing, turn loop, reaction/block windows, and end-of-match summary.
 */

import { ROLES } from '../config/roles.js';
import {
  state,
  uiFlow,
  resetStateForNewMatch,
  getPlayer,
  getLivingPlayers,
  getAliveCards,
  delay,
  addLog,
  escapeHTML
} from '../state/gameState.js';
import { checkVictory, advanceTurn, calculateStealAmount } from './rules.js';
import { aiChooseAction, aiChooseBestTarget, aiDecideChallenge, aiDecideBlock } from '../ai/aiEngine.js';
import { sfx } from '../audio/soundEngine.js';
import { setActionBanner } from '../ui/banner.js';
import {
  animateFlyingCoins,
  animateFlyingCard,
  showTurnArrow,
  startTimerRing,
  stopTimer
} from '../ui/animations.js';
import {
  renderAllSeats,
  bumpCoinCounter,
  setPodBadge,
  clearPodBadges
} from '../ui/seatRenderer.js';
import {
  renderBottomTrayWaiting,
  renderHumanActionBar,
  resolveHumanAction,
  closeTargetSelection,
  promptHumanReaction
} from '../ui/actionDock.js';
import { openMatchSummaryModal } from '../ui/modals.js';
import {
  hideSpotlight,
  runChallengeSpotlight,
  terminateOneCard,
  runExchangeFlow
} from './spotlightFlow.js';

/**
 * Open a reaction window allowing opponents to Pass, Challenge, or Block an action.
 */
async function runReactionWindow({
  actor,
  target = null,
  claimedRole = null,
  canBlockRoles = [],
  anyoneCanBlock = false,
  promptForHuman = ''
}) {
  const matchId = state.matchId;
  const responders = getLivingPlayers().filter(p => p.id !== actor.id);
  if (responders.length === 0) return { outcome: 'PASS' };

  const human = responders.find(p => p.isHuman);
  const aiResponders = responders.filter(p => !p.isHuman);

  const aiPlans = aiResponders.map(ai => {
    const isTarget = target && target.id === ai.id;
    const canThisAiBlock = canBlockRoles.length > 0 && (anyoneCanBlock || isTarget);
    const isFatal = Boolean(target && target.id === ai.id && claimedRole === 'SHADOW');

    if (canThisAiBlock) {
      const blockRole = aiDecideBlock(ai, canBlockRoles, isFatal);
      if (blockRole) return { ai, decision: 'BLOCK', role: blockRole };
    }
    if (claimedRole) {
      const lastCardDanger = isFatal && getAliveCards(ai).length === 1;
      if (aiDecideChallenge(ai, claimedRole, isTarget, lastCardDanger)) {
        return { ai, decision: 'CHALLENGE' };
      }
    }
    return { ai, decision: 'PASS' };
  });

  let humanResult = { decision: 'PASS' };
  let interruptedByAI = null;

  if (human) {
    const humanIsTarget = target && target.id === 1;
    const humanCanBlock = canBlockRoles.length > 0 && (anyoneCanBlock || humanIsTarget);
    const humanCanChallenge = Boolean(claimedRole);
    const aiCancel = { cancelled: false };

    const runAiStagger = async () => {
      for (const plan of aiPlans) {
        await delay(1000 + Math.random() * 500, matchId);
        if (aiCancel.cancelled || state.matchId !== matchId) return;

        if (plan.decision === 'PASS') {
          sfx.play('pass');
          setPodBadge(plan.ai.id, 'pass', '👍');
        } else if (plan.decision === 'CHALLENGE' || plan.decision === 'BLOCK') {
          if (!(humanIsTarget && plan.decision === 'BLOCK')) {
            interruptedByAI = plan;
            if (uiFlow.pendingHumanResolver) {
              const resolver = uiFlow.pendingHumanResolver;
              uiFlow.pendingHumanResolver = null;
              stopTimer();
              resolver({ decision: 'INTERRUPTED' });
            }
            return;
          }
        }
      }
    };

    runAiStagger().catch(() => {});

    humanResult = await promptHumanReaction({
      promptText: promptForHuman,
      canChallenge: humanCanChallenge,
      canBlock: humanCanBlock,
      blockRoles: canBlockRoles
    });
    aiCancel.cancelled = true;
    renderBottomTrayWaiting('Resolving reactions...');
  }

  if (human && humanResult.decision === 'CHALLENGE') {
    setPodBadge(1, 'challenge', '👎 Challenge');
    await delay(900, matchId);
    return { outcome: 'CHALLENGE', challenger: human };
  }
  if (human && humanResult.decision === 'BLOCK') {
    return { outcome: 'BLOCK', blocker: human, blockRole: humanResult.role };
  }
  if (human && humanResult.decision === 'PASS') {
    setPodBadge(1, 'pass', '👍');
  }

  if (interruptedByAI) {
    if (interruptedByAI.decision === 'CHALLENGE') {
      sfx.play('challenge');
      setPodBadge(interruptedByAI.ai.id, 'challenge', '👎 Challenge');
      await delay(1000, matchId);
      return { outcome: 'CHALLENGE', challenger: interruptedByAI.ai };
    }
    if (interruptedByAI.decision === 'BLOCK') {
      return { outcome: 'BLOCK', blocker: interruptedByAI.ai, blockRole: interruptedByAI.role };
    }
  }

  // Show remaining AI staggered reactions
  for (const plan of aiPlans) {
    if (state.podBadges[plan.ai.id]) continue;
    await delay(1000 + Math.random() * 450, matchId);
    if (plan.decision === 'CHALLENGE') {
      sfx.play('challenge');
      setPodBadge(plan.ai.id, 'challenge', '👎 Challenge');
      await delay(1000, matchId);
      return { outcome: 'CHALLENGE', challenger: plan.ai };
    }
    if (plan.decision === 'BLOCK') {
      return { outcome: 'BLOCK', blocker: plan.ai, blockRole: plan.role };
    }
    sfx.play('pass');
    setPodBadge(plan.ai.id, 'pass', '👍');
  }

  await delay(750, matchId);
  return { outcome: 'PASS' };
}

/**
 * Announce a block attempt and give the table a window to challenge the blocker.
 * Returns `true` if the block succeeded, `false` if the blocker was caught bluffing.
 */
async function resolveBlockAttempt(blocker, blockRole, blockContextText) {
  const matchId = state.matchId;
  sfx.play('block');
  state.podBadges = {};
  setPodBadge(blocker.id, 'block', `🛡️ ${ROLES[blockRole].name}`);
  setActionBanner({
    icon: '🛡️',
    main: `${blocker.name} Blocks!`,
    sub: `Claims ${ROLES[blockRole].name} (${blockContextText})`,
    tone: 'block'
  });
  addLog(`${blocker.name} claims ${ROLES[blockRole].name} to ${blockContextText}!`, 'block');

  await delay(1800, matchId);

  const res = await runReactionWindow({
    actor: blocker,
    claimedRole: blockRole,
    canBlockRoles: [],
    promptForHuman: `Believe Seat ${blocker.id} holds ${ROLES[blockRole].name} to block?`
  });

  if (res.outcome === 'CHALLENGE') {
    return await runChallengeSpotlight(res.challenger, blocker, blockRole, blockContextText);
  }

  addLog(`Block by ${blocker.name} accepted.`, 'block');
  await delay(800, matchId);
  return true;
}

/**
 * Shared reaction + post-challenge block flow for targeted role attacks (Steal & Assassinate).
 * Returns `{ proceeds, blocked }`.
 */
async function resolveTargetedAttackReaction({
  actor,
  target,
  claimedRole,
  challengeLabel,
  blockRoles,
  blockContextText,
  initialPrompt,
  postChallengePrompt,
  isFatalAttack
}) {
  const res = await runReactionWindow({
    actor,
    target,
    claimedRole,
    canBlockRoles: blockRoles,
    anyoneCanBlock: false,
    promptForHuman: initialPrompt
  });

  let proceeds = true;
  let blocked = false;

  if (res.outcome === 'CHALLENGE') {
    proceeds = await runChallengeSpotlight(res.challenger, actor, claimedRole, challengeLabel);
    if (proceeds && !checkVictory(state) && !target.eliminated) {
      if (target.isHuman) {
        const postBlock = await promptHumanReaction({
          promptText: postChallengePrompt,
          canChallenge: false,
          canBlock: true,
          blockRoles
        });
        if (postBlock.decision === 'BLOCK') {
          blocked = await resolveBlockAttempt(target, postBlock.role, blockContextText);
        }
      } else {
        const aiBlockRole = aiDecideBlock(target, blockRoles, isFatalAttack);
        if (aiBlockRole) {
          blocked = await resolveBlockAttempt(target, aiBlockRole, blockContextText);
        }
      }
    }
  } else if (res.outcome === 'BLOCK') {
    blocked = await resolveBlockAttempt(res.blocker, res.blockRole, blockContextText);
  }

  return { proceeds, blocked };
}

async function promptActorForTurnAction(actor, matchId) {
  if (actor.isHuman) {
    renderHumanActionBar();
    const action = await new Promise((resolve, reject) => {
      uiFlow.pendingHumanResolver = act => {
        if (state.matchId !== matchId) reject(new Error('MATCH_CANCELLED'));
        else resolve(act);
      };
      startTimerRing(1, 20000, () => {
        closeTargetSelection();
        if (actor.coins >= 10) {
          resolveHumanAction({ type: 'RAID', targetId: aiChooseBestTarget(actor, 'RAID') });
        } else {
          resolveHumanAction({ type: 'INCOME' });
        }
      });
    });
    renderBottomTrayWaiting('Performing action...');
    return action;
  }

  startTimerRing(actor.id, 0);
  renderBottomTrayWaiting(`${actor.name} is thinking...`);
  await delay(1300 + Math.random() * 400, matchId);
  stopTimer();
  return aiChooseAction(actor);
}

async function executeIncome(actor, matchId) {
  setActionBanner({ icon: '🪙', main: 'Income +1', sub: `${actor.name} takes 1 coin`, tone: 'income' });
  addLog(`${actor.name} takes Income (+1 coin).`, 'action');
  await delay(500, matchId);
  animateFlyingCoins('center', actor.id, 1);
  await delay(900, matchId);
  actor.coins += 1;
  renderAllSeats();
  bumpCoinCounter(actor.id);
  await delay(950, matchId);
}

async function executeRaid(actor, target, matchId) {
  setActionBanner({
    icon: '⚔️',
    main: 'Raid -7',
    sub: `${actor.name} → ${target.name} (unblockable)`,
    tone: 'raid'
  });
  state.targetMark = { playerId: target.id, label: 'RAID Target' };
  actor.coins -= 7;
  renderAllSeats();
  bumpCoinCounter(actor.id);
  animateFlyingCoins(actor.id, 'center', 4);
  addLog(`${actor.name} launches a RAID (-7 coins) on ${target.name}!`, 'attack');
  await delay(1800, matchId);
  await terminateOneCard(target, `${target.name} RAIDED by ${actor.name}`, 'Unblockable Coup RAID');
}

async function executeForeignAid(actor, matchId) {
  setActionBanner({
    icon: '📜',
    main: 'Foreign Aid +2',
    sub: `${actor.name} • Blocked by BARON`,
    tone: 'aid'
  });
  addLog(`${actor.name} requests Foreign Aid (+2 coins).`, 'action');
  await delay(1800, matchId);

  const res = await runReactionWindow({
    actor,
    canBlockRoles: ['BARON'],
    anyoneCanBlock: true,
    promptForHuman: 'BARON can block Foreign Aid (+2)'
  });

  let blocked = false;
  if (res.outcome === 'BLOCK') {
    blocked = await resolveBlockAttempt(res.blocker, 'BARON', 'Block Foreign Aid');
  }

  if (!blocked && !checkVictory(state) && !actor.eliminated) {
    animateFlyingCoins('center', actor.id, 2);
    await delay(920, matchId);
    actor.coins += 2;
    renderAllSeats();
    bumpCoinCounter(actor.id);
    addLog(`${actor.name} gained +2 coins from Foreign Aid.`, 'action');
    await delay(850, matchId);
  }
}

async function executeTax(actor, matchId) {
  setActionBanner({ icon: '🎩', main: 'Tax +3', sub: `${actor.name} claims BARON`, tone: 'tax' });
  addLog(`${actor.name} claims BARON for Tax (+3 coins).`, 'action');
  await delay(1800, matchId);

  const res = await runReactionWindow({
    actor,
    claimedRole: 'BARON',
    promptForHuman: `Believe Seat ${actor.id} holds BARON for Tax +3?`
  });

  let proceeds = true;
  if (res.outcome === 'CHALLENGE') {
    proceeds = await runChallengeSpotlight(res.challenger, actor, 'BARON', 'Tax +3');
  }

  if (proceeds && !checkVictory(state) && !actor.eliminated) {
    animateFlyingCoins('center', actor.id, 3);
    await delay(960, matchId);
    actor.coins += 3;
    renderAllSeats();
    bumpCoinCounter(actor.id);
    addLog(`${actor.name} collected +3 coins from Tax.`, 'action');
    await delay(850, matchId);
  }
}

async function executeExchange(actor, matchId) {
  setActionBanner({ icon: '✨', main: 'Exchange', sub: `${actor.name} claims MAGICIAN`, tone: 'exchange' });
  addLog(`${actor.name} claims MAGICIAN to Exchange cards.`, 'action');
  await delay(1800, matchId);

  const res = await runReactionWindow({
    actor,
    claimedRole: 'MAGICIAN',
    promptForHuman: `Believe Seat ${actor.id} holds MAGICIAN?`
  });

  let proceeds = true;
  if (res.outcome === 'CHALLENGE') {
    proceeds = await runChallengeSpotlight(res.challenger, actor, 'MAGICIAN', 'Exchange');
  }

  if (proceeds && !checkVictory(state) && !actor.eliminated) {
    await runExchangeFlow(actor);
  }
}

async function executeSteal(actor, target, matchId) {
  setActionBanner({
    icon: '🎭',
    main: 'Steal +2',
    sub: `${actor.name} → ${target.name} (BANDITS)`,
    tone: 'steal'
  });
  state.targetMark = { playerId: target.id, label: 'Steal Target' };
  renderAllSeats();
  addLog(`${actor.name} claims BANDITS to Steal from ${target.name}.`, 'attack');
  await delay(1800, matchId);

  const initialPrompt = target.isHuman
    ? `Seat ${actor.id} is Stealing from you! Block or Challenge?`
    : `Believe Seat ${actor.id} holds BANDITS to Steal?`;

  const { proceeds, blocked } = await resolveTargetedAttackReaction({
    actor,
    target,
    claimedRole: 'BANDITS',
    challengeLabel: 'Steal +2',
    blockRoles: ['BANDITS', 'MAGICIAN'],
    blockContextText: 'Block Steal',
    initialPrompt,
    postChallengePrompt: 'Steal still active! Block with BANDITS or MAGICIAN?',
    isFatalAttack: false
  });

  if (proceeds && !blocked && !checkVictory(state) && !actor.eliminated && !target.eliminated) {
    const stolen = calculateStealAmount(target);
    if (stolen > 0) {
      animateFlyingCoins(target.id, actor.id, stolen);
      await delay(940, matchId);
      target.coins -= stolen;
      actor.coins += stolen;
      renderAllSeats();
      bumpCoinCounter(target.id);
      bumpCoinCounter(actor.id);
      addLog(`${actor.name} stole ${stolen} coin${stolen > 1 ? 's' : ''} from ${target.name}.`, 'attack');
    } else {
      addLog(`${target.name} had 0 coins to steal.`, 'info');
    }
    await delay(850, matchId);
  }
}

async function executeAssassinate(actor, target, matchId) {
  // Official Coup rule: 3 coins paid upfront regardless of challenge or block
  actor.coins -= 3;
  setActionBanner({
    icon: '🗡️',
    main: 'Assassinate -3',
    sub: `${actor.name} → ${target.name} (SHADOW)`,
    tone: 'assassinate'
  });
  state.targetMark = { playerId: target.id, label: 'Assassinate!' };
  renderAllSeats();
  bumpCoinCounter(actor.id);
  animateFlyingCoins(actor.id, 'center', 3);
  addLog(`${actor.name} pays 3 coins & claims SHADOW to Assassinate ${target.name}!`, 'attack');
  await delay(1800, matchId);

  const initialPrompt = target.isHuman
    ? `Seat ${actor.id} is Assassinating you! Block with COUNTESS?`
    : `Believe Seat ${actor.id} holds SHADOW to Assassinate?`;

  const { proceeds, blocked } = await resolveTargetedAttackReaction({
    actor,
    target,
    claimedRole: 'SHADOW',
    challengeLabel: 'Assassinate -3',
    blockRoles: ['COUNTESS'],
    blockContextText: 'Block Assassinate',
    initialPrompt,
    postChallengePrompt: 'Assassination incoming! Block with COUNTESS?',
    isFatalAttack: true
  });

  if (proceeds && !blocked && !checkVictory(state) && !target.eliminated) {
    await terminateOneCard(target, `${target.name} ASSASSINATED by ${actor.name}`, 'Shadow Assassination succeeded');
  }
}

async function executeTurn() {
  const matchId = state.matchId;
  if (checkVictory(state)) return;

  while (state.players[state.turnIndex].eliminated) {
    state.turnIndex = (state.turnIndex + 1) % state.players.length;
  }

  const actor = state.players[state.turnIndex];
  clearPodBadges();
  showTurnArrow(actor.id);
  renderAllSeats();

  setActionBanner({
    icon: actor.isHuman ? '🎯' : '💭',
    main: `${actor.name}'s Turn`,
    sub: actor.isHuman ? 'Choose an action below' : 'Thinking of a move...',
    tone: 'neutral'
  });

  const action = await promptActorForTurnAction(actor, matchId);

  switch (action.type) {
    case 'INCOME':
      await executeIncome(actor, matchId);
      break;
    case 'RAID':
      await executeRaid(actor, getPlayer(action.targetId), matchId);
      break;
    case 'FOREIGN_AID':
      await executeForeignAid(actor, matchId);
      break;
    case 'TAX':
      await executeTax(actor, matchId);
      break;
    case 'EXCHANGE':
      await executeExchange(actor, matchId);
      break;
    case 'STEAL':
      await executeSteal(actor, getPlayer(action.targetId), matchId);
      break;
    case 'ASSASSINATE':
      await executeAssassinate(actor, getPlayer(action.targetId), matchId);
      break;
  }

  if (checkVictory(state)) return;
  advanceTurn(state);
}

function handleMatchOver() {
  stopTimer();
  clearPodBadges();
  const winner = getPlayer(state.winnerId);
  const humanWon = Boolean(winner && winner.id === 1);

  if (winner) winner.cards.forEach(c => (c.revealed = true));
  renderAllSeats(true);
  sfx.play(humanWon ? 'victory' : 'defeat');
  addLog(`🏆 ${winner ? winner.name : 'Unknown'} WINS THE MATCH!`, 'win');

  setActionBanner({
    icon: '🏆',
    main: humanWon ? 'VICTORY!' : `${winner ? winner.name : 'Opponent'} Wins`,
    sub: 'Match complete',
    tone: humanWon ? 'income' : 'challenge'
  });

  const tray = document.getElementById('bottom-tray');
  tray.innerHTML = `
    <div class="flex flex-col items-center justify-center gap-1.5 h-full">
      <div class="font-display text-xs font-bold ${humanWon ? 'text-amber-300' : 'text-rose-300'}">
        ${humanWon ? 'You outbluffed the entire table!' : `${escapeHTML(winner.name)} claimed victory!`}
      </div>
      <button id="btn-end-continue" class="react-btn react-pass w-48">
        View Summary
      </button>
    </div>
  `;
  document.getElementById('btn-end-continue').onclick = () => {
    sfx.play('click');
    openMatchSummaryModal(humanWon, winner);
  };
}

/**
 * Start a fresh 4-player Coup match with animated dealing and turn loop.
 */
export async function startNewMatch() {
  stopTimer();
  hideSpotlight();
  closeTargetSelection();
  document.getElementById('summary-overlay').classList.remove('active');
  document.getElementById('settings-overlay').classList.remove('active');

  const matchId = resetStateForNewMatch();

  setActionBanner({
    icon: '🃏',
    main: 'Dealing Cards',
    sub: '2 hidden roles per player',
    tone: 'neutral'
  });
  renderBottomTrayWaiting('Dealing cards from 20-card deck...');
  renderAllSeats();
  addLog('New 4-player Coup match started (20-card deck).', 'info');

  try {
    await delay(550, matchId);
    const dealOrder = [2, 3, 4, 1];

    // Deal 2 hidden cards per player
    for (let round = 0; round < 2; round++) {
      for (const pid of dealOrder) {
        const p = getPlayer(pid);
        const role = state.deck.pop();
        p.cards.push({ role, alive: true, revealed: false });
        animateFlyingCard('center', pid);
        renderAllSeats();
        await delay(280, matchId);
      }
    }
    await delay(550, matchId);

    // Deal 2 starting coins per player
    setActionBanner({
      icon: '🪙',
      main: 'Starting Treasury',
      sub: '2 gold coins per player',
      tone: 'income'
    });
    for (const pid of dealOrder) {
      const p = getPlayer(pid);
      animateFlyingCoins('center', pid, 2);
      p.coins = 2;
      renderAllSeats();
      bumpCoinCounter(pid);
      await delay(320, matchId);
    }
    await delay(650, matchId);

    // Reveal the human player's 2 role cards
    const human = getPlayer(1);
    human.cards.forEach(c => (c.revealed = true));
    sfx.play('flip');
    renderAllSeats();
    await delay(650, matchId);

    while (!state.matchOver && state.matchId === matchId) {
      await executeTurn();
    }

    if (state.matchId === matchId && state.matchOver) {
      handleMatchOver();
    }
  } catch (err) {
    if (err.message !== 'MATCH_CANCELLED') {
      console.error('Match error:', err);
    }
  }
}
