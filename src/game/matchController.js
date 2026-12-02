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
  const blockedActionName = blockContextText.replace(/^Block\s+/i, '');
  animateActionCallout({
    actorId: blocker.id,
    icon: '🛡️',
    title: `Block (${ROLES[blockRole].name})`,
    detail: `${blocker.name} blocks ${originalActor.name} (${blockedActionName})`,
    tone: 'block'
  });
  state.podBadges = {};
  setPodBadge(blocker.id, 'block', `🛡️ Block (${ROLES[blockRole].name})`);
  setActionBanner({
    icon: '🛡️',
    phase: 'BLOCK',
    main: `${blocker.name} blocks ${originalActor.name}`,
    sub: `Claims ${ROLES[blockRole].name} • Challenge?`,
    tone: 'block'
  });
  addLog(`${blocker.name} claims ${ROLES[blockRole].name} to ${blockContextText} against ${originalActor.name}.`, 'block');

  await delay(2050, matchId);

  const res = await runReactionWindow({
    actor: blocker,
    claimedRole: blockRole,
    canBlockRoles: [],
    promptForHuman: `${blocker.name} blocks ${originalActor.name} (${ROLES[blockRole].name})`,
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

async function executeIncome(actor, matchId) {
  animateActionCallout({
    actorId: actor.id,
    icon: '🪙',
    title: 'Income +1',
    detail: `${actor.name} +1 coin`,
    tone: 'income'
  });
  setTurnAction(actor, '🪙 Income +1', 'income');
  setActionBanner({
    icon: '🪙',
    phase: 'SAFE',
    main: `${actor.name} → Income +1`,
    sub: 'Safe action',
    tone: 'income'
  });
  addLog(`${actor.name} takes Income (+1 coin).`, 'action');
  await delay(1500, matchId);
  animateFlyingCoins('center', actor.id, 1);
  await delay(1100, matchId);
  actor.coins += 1;
  renderAllSeats();
  bumpCoinCounter(actor.id);
  await delay(950, matchId);
}

async function executeRaid(actor, target, matchId) {
  animateActionCallout({
    actorId: actor.id,
    icon: '⚔️',
    title: 'RAID -7',
    detail: `${actor.name} → ${target.name}`,
    tone: 'raid'
  });
  setTurnAction(actor, `⚔️ RAID → ${target.name}`, 'raid');
  setActionBanner({
    icon: '⚔️',
    phase: 'RAID',
    main: `${actor.name} → RAID → ${target.name}`,
    sub: '-7 🪙 • Unblockable',
    tone: 'raid'
  });
  state.targetMark = { playerId: target.id, label: 'RAID' };
  actor.coins -= 7;
  renderAllSeats();
  bumpCoinCounter(actor.id);
  animateFlyingCoins(actor.id, 'center', 4);
  addLog(`${actor.name} launches a RAID (-7 coins) on ${target.name}!`, 'attack');
  await delay(2100, matchId);
  await terminateOneCard(target, `${target.name} RAIDED`, `By ${actor.name} (-7 🪙)`);
}

async function executeForeignAid(actor, matchId) {
  animateActionCallout({
    actorId: actor.id,
    icon: '📜',
    title: 'Foreign Aid +2',
    detail: `${actor.name} +2 coins`,
    tone: 'aid'
  });
  setTurnAction(actor, '📜 Aid +2', 'aid');
  setActionBanner({
    icon: '📜',
    phase: 'BLOCK?',
    main: `${actor.name} → Foreign Aid +2`,
    sub: 'Baron can block',
    tone: 'aid'
  });
  addLog(`${actor.name} requests Foreign Aid (+2 coins).`, 'action');
  await delay(2050, matchId);

  const res = await runReactionWindow({
    actor,
    canBlockRoles: ['BARON'],
    anyoneCanBlock: true,
    promptForHuman: `${actor.name} → Foreign Aid +2`,
    waitingText: `Waiting on block...`
  });

  let blocked = false;
  if (res.outcome === 'BLOCK') {
    blocked = await resolveBlockAttempt(res.blocker, 'BARON', 'Block Foreign Aid', actor);
  }

  if (!blocked && !checkVictory(state) && !actor.eliminated) {
    animateFlyingCoins('center', actor.id, 2);
    await delay(1150, matchId);
    actor.coins += 2;
    renderAllSeats();
    bumpCoinCounter(actor.id);
    addLog(`${actor.name} gained +2 coins from Foreign Aid.`, 'action');
    await delay(950, matchId);
  }
}

async function executeTax(actor, matchId) {
  animateActionCallout({
    actorId: actor.id,
    icon: '🎩',
    title: 'Tax +3',
    detail: `${actor.name} (Baron)`,
    tone: 'tax'
  });
  setTurnAction(actor, '🎩 Tax +3', 'tax');
  setActionBanner({
    icon: '🎩',
    phase: 'CHALLENGE?',
    main: `${actor.name} → Tax +3`,
    sub: `Claims Baron`,
    tone: 'tax'
  });
  addLog(`${actor.name} claims BARON for Tax (+3 coins).`, 'action');
  await delay(2050, matchId);

  const res = await runReactionWindow({
    actor,
    claimedRole: 'BARON',
    promptForHuman: `${actor.name} → Tax +3 (Baron)`,
    waitingText: `Waiting on reactions...`
  });

  let proceeds = true;
  if (res.outcome === 'CHALLENGE') {
    proceeds = await runChallengeSpotlight(res.challenger, actor, 'BARON', 'Tax +3');
  }

  if (proceeds && !checkVictory(state) && !actor.eliminated) {
    animateFlyingCoins('center', actor.id, 3);
    await delay(1150, matchId);
    actor.coins += 3;
    renderAllSeats();
    bumpCoinCounter(actor.id);
    addLog(`${actor.name} collected +3 coins from Tax.`, 'action');
    await delay(950, matchId);
  }
}

async function executeExchange(actor, matchId) {
  animateActionCallout({
    actorId: actor.id,
    icon: '✨',
    title: 'Exchange',
    detail: `${actor.name} (Magician)`,
    tone: 'exchange'
  });
  setTurnAction(actor, '✨ Exchange', 'exchange');
  setActionBanner({
    icon: '✨',
    phase: 'CHALLENGE?',
    main: `${actor.name} → Exchange`,
    sub: `Claims Magician`,
    tone: 'exchange'
  });
  addLog(`${actor.name} claims MAGICIAN to Exchange cards.`, 'action');
  await delay(2050, matchId);

  const res = await runReactionWindow({
    actor,
    claimedRole: 'MAGICIAN',
    promptForHuman: `${actor.name} → Exchange (Magician)`,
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
  animateActionCallout({
    actorId: actor.id,
    icon: '🎭',
    title: 'Steal +2',
    detail: `${actor.name} → ${target.name} (Bandits)`,
    tone: 'steal'
  });
  setTurnAction(actor, `🎭 Steal → ${target.name}`, 'steal');
  setActionBanner({
    icon: '🎭',
    phase: '1/2 CHALLENGE?',
    main: `${actor.name} → Steal → ${target.name}`,
    sub: `Claims Bandits`,
    tone: 'steal'
  });
  state.targetMark = { playerId: target.id, label: 'Steal' };
  renderAllSeats();
  addLog(`${actor.name} claims BANDITS to Steal from ${target.name}.`, 'attack');
  await delay(2050, matchId);

  const challengePrompt = target.isHuman
    ? `1/2: ${actor.name} → Steal YOU (Bandits) • Block next`
    : `1/2: ${actor.name} → Steal ${target.name} (Bandits)`;

  const blockPrompt = `2/2: ${actor.name} steals YOU — Block?`;

  const { proceeds, blocked } = await resolveTargetedAttackReaction({
    actor,
    target,
    claimedRole: 'BANDITS',
    challengeLabel: 'Steal +2',
    blockRoles: ['BANDITS', 'MAGICIAN'],
    blockContextText: 'Block Steal',
    challengePrompt,
    blockPrompt,
    blockBannerSub: `${target.name}: Block (Bandits/Magician)?`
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
  animateActionCallout({
    actorId: actor.id,
    icon: '🗡️',
    title: 'Assassinate -3',
    detail: `${actor.name} → ${target.name} (Shadow)`,
    tone: 'assassinate'
  });
  setTurnAction(actor, `🗡️ Kill → ${target.name}`, 'assassinate');
  setActionBanner({
    icon: '🗡️',
    phase: '1/2 CHALLENGE?',
    main: `${actor.name} → Kill → ${target.name}`,
    sub: `-3 🪙 • Claims Shadow`,
    tone: 'assassinate'
  });
  state.targetMark = { playerId: target.id, label: 'Kill!' };
  renderAllSeats();
  bumpCoinCounter(actor.id);
  animateFlyingCoins(actor.id, 'center', 3);
  addLog(`${actor.name} pays 3 coins & claims SHADOW to Assassinate ${target.name}!`, 'attack');
  await delay(2050, matchId);

  const challengePrompt = target.isHuman
    ? `1/2: ${actor.name} → Kill YOU (Shadow) • Block next`
    : `1/2: ${actor.name} → Kill ${target.name} (Shadow)`;

  const blockPrompt = `2/2: ${actor.name} kills YOU — Block Countess?`;

  const { proceeds, blocked } = await resolveTargetedAttackReaction({
    actor,
    target,
    claimedRole: 'SHADOW',
    challengeLabel: 'Assassinate -3',
    blockRoles: ['COUNTESS'],
    blockContextText: 'Block Assassinate',
    challengePrompt,
    blockPrompt,
    blockBannerSub: `${target.name}: Block (Countess)?`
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
