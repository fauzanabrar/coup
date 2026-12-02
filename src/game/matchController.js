/**
 * Core Coup Match Controller:
 * Handles match setup, dealing, turn loop, reaction/block windows, and end-of-match summary.
 */

import { ROLES } from '../config/roles.js';
import { buildActionPresentation, buildBlockPresentation } from './actionDescriptors.js';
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
import { checkVictory, advanceTurn, calculateStealAmount, getStartingCoinsForSeat } from './rules.js';
import { aiChooseAction, aiChooseBestTarget, aiDecideChallenge, aiDecideBlock } from '../ai/aiEngine.js';
import { sfx } from '../audio/soundEngine.js';
import { setActionBanner } from '../ui/banner.js';
import {
  animateFlyingCoins,
  animateFlyingCard,
  animateActionCallout,
  showTurnArrow,
  clearTurnArrow,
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
 * Set the persistent on-seat action tag for the current turn's actor.
 */
function setTurnAction(actor, text, tone) {
  state.turnAction = actor ? { actorId: actor.id, text, tone } : null;
  renderAllSeats();
}

/**
 * Open a single-purpose reaction window:
 * - Challenge window (`claimedRole` set, `canBlockRoles` empty)
 * - Block window (`claimedRole` null, `canBlockRoles` non-empty)
 * Separating Challenge and Block into sequential official Coup windows prevents
 * a fast Block from cutting off another player's right to Challenge first.
 */
async function runReactionWindow({
  actor,
  target = null,
  claimedRole = null,
  canBlockRoles = [],
  anyoneCanBlock = false,
  promptForHuman = '',
  waitingText = 'Waiting for reactions...'
}) {
  const matchId = state.matchId;
  const isBlockWindow = canBlockRoles.length > 0 && !claimedRole;
  const responders = isBlockWindow && !anyoneCanBlock
    ? (target && !target.eliminated && target.id !== actor.id ? [target] : [])
    : getLivingPlayers().filter(p => p.id !== actor.id);

  if (responders.length === 0) return { outcome: 'PASS' };

  const human = responders.find(p => p.isHuman);
  const aiResponders = responders.filter(p => !p.isHuman);
  const isFatal = Boolean(claimedRole === 'SHADOW' || blockRolesHasFatal(canBlockRoles, promptForHuman));

  const aiPlans = aiResponders.map(ai => {
    const isTarget = target && target.id === ai.id;
    if (isBlockWindow) {
      const fatalAttack = Boolean(isTarget && canBlockRoles.includes('COUNTESS'));
      const blockRole = aiDecideBlock(ai, canBlockRoles, fatalAttack);
      if (blockRole) return { ai, decision: 'BLOCK', role: blockRole };
    } else if (claimedRole) {
      const lastCardDanger = Boolean(isTarget && claimedRole === 'SHADOW' && getAliveCards(ai).length === 1);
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
    const humanCanBlock = isBlockWindow && (anyoneCanBlock || humanIsTarget);
    const humanCanChallenge = Boolean(claimedRole);
    const aiCancel = { cancelled: false };

    const runAiStagger = async () => {
      for (const plan of aiPlans) {
        await delay(1150 + Math.random() * 450, matchId);
        if (aiCancel.cancelled || state.matchId !== matchId) return;

        if (plan.decision === 'PASS') {
          sfx.play('pass');
          setPodBadge(plan.ai.id, 'pass', '👍 Pass');
        } else {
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
    };

    runAiStagger().catch(() => {});

    humanResult = await promptHumanReaction({
      promptText: promptForHuman,
      canChallenge: humanCanChallenge,
      canBlock: humanCanBlock,
      blockRoles: canBlockRoles
    });
    aiCancel.cancelled = true;
    renderBottomTrayWaiting(waitingText);
  } else {
    renderBottomTrayWaiting(waitingText);
  }

  if (human && humanResult.decision === 'CHALLENGE') {
    setPodBadge(1, 'challenge', '👎 Challenge');
    await delay(1150, matchId);
    return { outcome: 'CHALLENGE', challenger: human };
  }
  if (human && humanResult.decision === 'BLOCK') {
    return { outcome: 'BLOCK', blocker: human, blockRole: humanResult.role };
  }
  if (human && humanResult.decision === 'PASS') {
    setPodBadge(1, 'pass', '👍 Pass');
  }

  if (interruptedByAI) {
    if (interruptedByAI.decision === 'CHALLENGE') {
      sfx.play('challenge');
      setPodBadge(interruptedByAI.ai.id, 'challenge', '👎 Challenge');
      await delay(1150, matchId);
      return { outcome: 'CHALLENGE', challenger: interruptedByAI.ai };
    }
    if (interruptedByAI.decision === 'BLOCK') {
      return { outcome: 'BLOCK', blocker: interruptedByAI.ai, blockRole: interruptedByAI.role };
    }
  }

  // Show remaining AI staggered reactions
  for (const plan of aiPlans) {
    if (state.podBadges[plan.ai.id]) continue;
    await delay(1100 + Math.random() * 450, matchId);
    if (plan.decision === 'CHALLENGE') {
      sfx.play('challenge');
      setPodBadge(plan.ai.id, 'challenge', '👎 Challenge');
      await delay(1150, matchId);
      return { outcome: 'CHALLENGE', challenger: plan.ai };
    }
    if (plan.decision === 'BLOCK') {
      return { outcome: 'BLOCK', blocker: plan.ai, blockRole: plan.role };
    }
    sfx.play('pass');
    setPodBadge(plan.ai.id, 'pass', '👍 Pass');
  }

  await delay(950, matchId);
  return { outcome: 'PASS' };
}

function blockRolesHasFatal(blockRoles, promptText) {
  return blockRoles.includes('COUNTESS') || String(promptText).includes('COUNTESS');
}

/**
 * Announce a block attempt and give the table a window to challenge the blocker.
 * Returns `true` if the block succeeded, `false` if the blocker was caught bluffing.
 */
async function resolveBlockAttempt(blocker, blockRole, blockContextText, originalActor) {
  const matchId = state.matchId;
  sfx.play('block');
  const pres = buildBlockPresentation(blocker, blockRole, blockContextText, originalActor);
  animateActionCallout(pres.callout);
  state.podBadges = {};
  setPodBadge(blocker.id, 'block', pres.podText);
  setActionBanner(pres.banner);
  addLog(pres.logText, 'block');

  await delay(2050, matchId);

  const res = await runReactionWindow({
    actor: blocker,
    claimedRole: blockRole,
    canBlockRoles: [],
    promptForHuman: pres.promptText,
    waitingText: `Waiting on block reactions...`
  });

  if (res.outcome === 'CHALLENGE') {
    return await runChallengeSpotlight(res.challenger, blocker, blockRole, blockContextText);
  }

  addLog(`Block by ${blocker.name} accepted.`, 'block');
  await delay(1000, matchId);
  return true;
}

/**
 * Sequential official Coup reaction flow for targeted role attacks (Steal & Assassinate):
 * 1. Action Challenge Window (any opponent can challenge claimedRole)
 * 2. Target Block Window (only target can block if action still proceeds)
 * Returns `{ proceeds, blocked }`.
 */
async function resolveTargetedAttackReaction({
  actor,
  target,
  claimedRole,
  challengeLabel,
  blockRoles,
  blockContextText,
  challengePrompt,
  blockPrompt,
  blockBannerSub
}) {
  const challengeRes = await runReactionWindow({
    actor,
    target,
    claimedRole,
    canBlockRoles: [],
    anyoneCanBlock: false,
    promptForHuman: challengePrompt,
    waitingText: `Waiting on challenge...`
  });

  let proceeds = true;
  let blocked = false;

  if (challengeRes.outcome === 'CHALLENGE') {
    proceeds = await runChallengeSpotlight(challengeRes.challenger, actor, claimedRole, challengeLabel);
  }

  if (proceeds && !checkVictory(state) && !target.eliminated) {
    state.podBadges = {};
    setActionBanner({
      icon: ROLES[claimedRole].icon,
      phase: '2/2 BLOCK?',
      main: `${actor.name} → ${challengeLabel} → ${target.name}`,
      sub: blockBannerSub,
      tone: claimedRole === 'SHADOW' ? 'assassinate' : 'steal'
    });
    renderAllSeats();
    await delay(650, state.matchId);

    const blockRes = await runReactionWindow({
      actor,
      target,
      claimedRole: null,
      canBlockRoles: blockRoles,
      anyoneCanBlock: false,
      promptForHuman: blockPrompt,
      waitingText: `Waiting on ${target.name}...`
    });

    if (blockRes.outcome === 'BLOCK') {
      blocked = await resolveBlockAttempt(blockRes.blocker, blockRes.blockRole, blockContextText, actor);
    }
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
    renderBottomTrayWaiting('Sending action...');
    return action;
  }

  startTimerRing(actor.id, 0);
  renderBottomTrayWaiting(`${actor.name} choosing...`);
  await delay(1450 + Math.random() * 450, matchId);
  stopTimer();
  return aiChooseAction(actor);
}

/** Display the declared action's callout, seat badge, top banner, optional target marker, and log entry. */
function announceAction(actor, pres, target = null, logTone = 'action') {
  animateActionCallout(pres.callout);
  setTurnAction(actor, pres.podText, pres.callout.tone);
  setActionBanner(pres.banner);
  if (target && pres.targetLabel) {
    state.targetMark = { playerId: target.id, label: pres.targetLabel };
  }
  addLog(pres.logText, logTone);
}

/** Fly treasury coins to `actor`, credit balance, refresh seat UI, and pause for readability. */
async function awardTreasuryCoins(actor, amount, matchId, { logText = null, flyMs = 1150, settleMs = 950 } = {}) {
  animateFlyingCoins('center', actor.id, amount);
  await delay(flyMs, matchId);
  actor.coins += amount;
  renderAllSeats();
  bumpCoinCounter(actor.id);
  if (logText) addLog(logText, 'action');
  await delay(settleMs, matchId);
}

async function executeIncome(actor, matchId) {
  announceAction(actor, buildActionPresentation('INCOME', actor));
  await delay(1500, matchId);
  await awardTreasuryCoins(actor, 1, matchId, { flyMs: 1100 });
}

async function executeRaid(actor, target, matchId) {
  const pres = buildActionPresentation('RAID', actor, target);
  actor.coins -= 7;
  announceAction(actor, pres, target, 'attack');
  renderAllSeats();
  bumpCoinCounter(actor.id);
  animateFlyingCoins(actor.id, 'center', 4);
  await delay(2100, matchId);
  await terminateOneCard(target, `${target.name} RAIDED`, `By ${actor.name} (-7 🪙)`);
}

async function executeForeignAid(actor, matchId) {
  const pres = buildActionPresentation('FOREIGN_AID', actor);
  announceAction(actor, pres);
  await delay(2050, matchId);

  const res = await runReactionWindow({
    actor,
    canBlockRoles: ['BARON'],
    anyoneCanBlock: true,
    promptForHuman: pres.promptText,
    waitingText: `Waiting on block...`
  });

  let blocked = false;
  if (res.outcome === 'BLOCK') {
    blocked = await resolveBlockAttempt(res.blocker, 'BARON', 'Block Foreign Aid', actor);
  }

  if (!blocked && !checkVictory(state) && !actor.eliminated) {
    await awardTreasuryCoins(actor, 2, matchId, {
      logText: `${actor.name} gained +2 coins from Foreign Aid.`
    });
  }
}

async function executeTax(actor, matchId) {
  const pres = buildActionPresentation('TAX', actor);
  announceAction(actor, pres);
  await delay(2050, matchId);

  const res = await runReactionWindow({
    actor,
    claimedRole: 'BARON',
    promptForHuman: pres.promptText,
    waitingText: `Waiting on reactions...`
  });

  let proceeds = true;
  if (res.outcome === 'CHALLENGE') {
    proceeds = await runChallengeSpotlight(res.challenger, actor, 'BARON', 'Tax +3');
  }

  if (proceeds && !checkVictory(state) && !actor.eliminated) {
    await awardTreasuryCoins(actor, 3, matchId, {
      logText: `${actor.name} collected +3 coins from Tax.`
    });
  }
}

async function executeExchange(actor, matchId) {
  const pres = buildActionPresentation('EXCHANGE', actor);
  announceAction(actor, pres);
  await delay(2050, matchId);

  const res = await runReactionWindow({
    actor,
    claimedRole: 'MAGICIAN',
    promptForHuman: pres.promptText,
    waitingText: `Waiting on reactions...`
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
  const pres = buildActionPresentation('STEAL', actor, target);
  const cfg = pres.reactionConfig;
  announceAction(actor, pres, target, 'attack');
  renderAllSeats();
  await delay(2050, matchId);

  const { proceeds, blocked } = await resolveTargetedAttackReaction({
    actor,
    target,
    claimedRole: cfg.claimedRole,
    challengeLabel: cfg.challengeLabel,
    blockRoles: cfg.blockRoles,
    blockContextText: cfg.blockContextText,
    challengePrompt: cfg.promptForChallenge(target.isHuman),
    blockPrompt: cfg.blockPrompt,
    blockBannerSub: cfg.blockBannerSub
  });

  if (proceeds && !blocked && !checkVictory(state) && !actor.eliminated && !target.eliminated) {
    const stolen = calculateStealAmount(target);
    if (stolen > 0) {
      animateFlyingCoins(target.id, actor.id, stolen);
      await delay(1150, matchId);
      target.coins -= stolen;
      actor.coins += stolen;
      renderAllSeats();
      bumpCoinCounter(target.id);
      bumpCoinCounter(actor.id);
      addLog(`${actor.name} stole ${stolen} coin${stolen > 1 ? 's' : ''} from ${target.name}.`, 'attack');
    } else {
      addLog(`${target.name} had 0 coins to steal.`, 'info');
    }
    await delay(950, matchId);
  }
}

async function executeAssassinate(actor, target, matchId) {
  // Paid upfront visually; refunded if invalidated by a successful Challenge, kept spent if Blocked.
  actor.coins -= 3;
  const pres = buildActionPresentation('ASSASSINATE', actor, target);
  const cfg = pres.reactionConfig;
  announceAction(actor, pres, target, 'attack');
  renderAllSeats();
  bumpCoinCounter(actor.id);
  animateFlyingCoins(actor.id, 'center', 3);
  await delay(2050, matchId);

  const { proceeds, blocked } = await resolveTargetedAttackReaction({
    actor,
    target,
    claimedRole: cfg.claimedRole,
    challengeLabel: cfg.challengeLabel,
    blockRoles: cfg.blockRoles,
    blockContextText: cfg.blockContextText,
    challengePrompt: cfg.promptForChallenge(target.isHuman),
    blockPrompt: cfg.blockPrompt,
    blockBannerSub: cfg.blockBannerSub
  });

  if (!proceeds) {
    // Official Coup rule: coins paid for an action invalidated by a successful Challenge are returned
    if (!actor.eliminated) {
      actor.coins += 3;
      animateFlyingCoins('center', actor.id, 3);
      renderAllSeats();
      bumpCoinCounter(actor.id);
      addLog(`3 coins refunded to ${actor.name} (Assassinate failed by challenge).`, 'info');
      await delay(1150, matchId);
    }
    return;
  }

  if (blocked) {
    addLog(`${actor.name}'s 3 coins remain spent on the blocked Assassination.`, 'info');
    return;
  }

  if (!checkVictory(state) && !target.eliminated) {
    await terminateOneCard(target, `${target.name} ASSASSINATED`, `By ${actor.name}`);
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
  renderAllSeats();
  showTurnArrow(actor.id);

  setActionBanner({
    icon: actor.isHuman ? '🎯' : '💭',
    phase: actor.isHuman ? 'YOUR TURN' : 'TURN',
    main: `${actor.name}'s Turn`,
    sub: actor.isHuman ? 'Pick an action' : 'Choosing...',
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
  clearTurnArrow();
  clearPodBadges();
  const winner = getPlayer(state.winnerId);
  const humanWon = Boolean(winner && winner.id === 1);

  if (winner) winner.cards.forEach(c => (c.revealed = true));
  renderAllSeats(true);
  sfx.play(humanWon ? 'victory' : 'defeat');
  addLog(`🏆 ${winner ? winner.name : 'Unknown'} WINS THE MATCH!`, 'win');

  setActionBanner({
    icon: '🏆',
    phase: 'GAME OVER',
    main: humanWon ? 'VICTORY!' : `${winner ? winner.name : 'Opponent'} Wins`,
    sub: '',
    tone: humanWon ? 'income' : 'challenge'
  });

  const tray = document.getElementById('bottom-tray');
  tray.innerHTML = `
    <div class="flex flex-col items-center justify-center gap-1.5 h-full">
      <div class="font-display text-xs font-bold ${humanWon ? 'text-amber-300' : 'text-rose-300'}">
        ${humanWon ? 'Victory!' : `${escapeHTML(winner.name)} Wins`}
      </div>
      <button id="btn-end-continue" class="react-btn react-pass w-48">
        Summary
      </button>
    </div>
  `;
  document.getElementById('btn-end-continue').onclick = () => {
    sfx.play('click');
    openMatchSummaryModal(humanWon, winner);
  };
}

let lastSoloPlayerCount = 4;

/**
 * Start a fresh 2-5 player Solo Coup match with animated dealing and turn loop.
 */
export async function startNewMatch(totalPlayers = lastSoloPlayerCount) {
  lastSoloPlayerCount = Math.min(5, Math.max(2, Number(totalPlayers) || 4));
  stopTimer();
  clearTurnArrow();
  hideSpotlight();
  closeTargetSelection();
  document.getElementById('summary-overlay').classList.remove('active');
  document.getElementById('settings-overlay').classList.remove('active');
  document.getElementById('main-menu-overlay')?.classList.remove('active');
  const centerHub = document.getElementById('center-hub');
  if (centerHub) centerHub.style.display = '';
  document.getElementById('lobby-center-card')?.classList.add('hidden');

  const matchId = resetStateForNewMatch(lastSoloPlayerCount);

  setActionBanner({
    icon: '🃏',
    phase: 'SETUP',
    main: 'Dealing Cards',
    sub: '2 cards each',
    tone: 'neutral'
  });
  renderBottomTrayWaiting('Dealing...');
  renderAllSeats();
  addLog(`New ${state.players.length}-player Solo Coup match started (15-card deck).`, 'info');

  try {
    await delay(700, matchId);
    const dealOrder = [...state.players.filter(p => p.id !== 1).map(p => p.id), 1];

    // Deal 2 hidden cards per player
    for (let round = 0; round < 2; round++) {
      for (const pid of dealOrder) {
        const p = getPlayer(pid);
        const role = state.deck.pop();
        p.cards.push({ role, alive: true, revealed: false });
        animateFlyingCard('center', pid);
        renderAllSeats();
        await delay(420, matchId);
      }
    }
    await delay(900, matchId);

    // Deal starting coins (2P rule: 1st player starts with 1 coin; 3-5P: 2 coins each)
    const isTwoPlayer = state.players.length === 2;
    setActionBanner({
      icon: '🪙',
      phase: 'SETUP',
      main: 'Starting Coins',
      sub: isTwoPlayer ? '1 coin P1, 2 coins P2' : '2 coins each',
      tone: 'income'
    });
    for (let idx = 0; idx < state.players.length; idx++) {
      const p = state.players[idx];
      const startCoins = getStartingCoinsForSeat(idx, state.players.length, 0);
      animateFlyingCoins('center', p.id, startCoins);
      p.coins = startCoins;
      renderAllSeats();
      bumpCoinCounter(p.id);
      await delay(520, matchId);
    }
    await delay(950, matchId);

    // Reveal the human player's 2 role cards
    const human = getPlayer(1);
    human.cards.forEach(c => (c.revealed = true));
    sfx.play('flip');
    renderAllSeats();
    await delay(1000, matchId);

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
