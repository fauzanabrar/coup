/**
 * Authoritative server-side Coup match engine for a multiplayer room.
 * Reuses pure game rules and AI logic from src/ while sanitizing private cards per viewer.
 */

import { ROLES } from '../src/config/roles.js';
import { buildActionPresentation, buildBlockPresentation } from '../src/game/actionDescriptors.js';
import { ACTION_COSTS, MANDATORY_RAID_COINS } from '../src/config/actions.js';
import { SERVER_MSG } from '../src/network/protocol.js';
import {
  createShuffledDeck,
  shuffleArray,
  getLivingPlayers,
  getAliveCards
} from '../src/state/gameState.js';
import { checkVictory, advanceTurn, calculateStealAmount, getEligibleTargets, getStartingCoinsForSeat } from '../src/game/rules.js';
import { aiChooseAction, aiChooseBestTarget, aiDecideChallenge, aiDecideBlock, aiChooseCardToLose, aiRankExchangePool } from '../src/ai/aiEngine.js';

const AI_PERSONALITIES = ['bluffer', 'cautious', 'analytical'];

/**
 * Strip secret card roles and deck contents before sending state to a specific player seat.
 */
export function sanitizeStateForViewer(roomState, viewerSeatId) {
  return {
    matchId: roomState.matchId,
    deckCount: roomState.deck.length,
    turnIndex: roomState.turnIndex,
    turnNumber: roomState.turnNumber,
    matchOver: roomState.matchOver,
    winnerId: roomState.winnerId,
    logs: roomState.logs,
    stats: roomState.statsBySeat[viewerSeatId] || { humanChallengesWon: 0, humanChallengesLost: 0 },
    podBadges: roomState.podBadges,
    turnAction: roomState.turnAction || null,
    targetMark: roomState.targetMark,
    players: roomState.players.map(p => ({
      id: p.id,
      name: p.name,
      avatarId: p.avatarId || String(p.id),
      isHuman: p.isHuman,
      isOut: Boolean(p.isOut),
      connected: p.connected,
      eliminated: p.eliminated,
      coins: p.coins,
      cards: p.cards.map(c => {
        const canSee = !c.alive || c.revealed || (p.id === viewerSeatId && c.ownerVisible) || (roomState.matchOver && roomState.winnerId === p.id);
        return {
          alive: c.alive,
          revealed: canSee,
          role: canSee ? c.role : null
        };
      })
    }))
  };
}

function createRoomPlayers(seatRoster, botRosterOrFlag = []) {
  const players = seatRoster.map(seat => ({
    id: seat.seatId,
    name: seat.name,
    avatarId: seat.avatarId || String(seat.seatId),
    isHuman: true,
    isOut: false,
    connected: seat.connected,
    personality: 'human',
    coins: 0,
    cards: [],
    eliminated: false
  }));

  if (Array.isArray(botRosterOrFlag)) {
    botRosterOrFlag.forEach((bot, botIdx) => {
      if (!players.some(p => p.id === bot.seatId)) {
        players.push({
          id: bot.seatId,
          name: bot.name || `Bot ${bot.seatId}`,
          avatarId: bot.avatarId || String(bot.seatId),
          isHuman: false,
          isOut: false,
          connected: true,
          personality: bot.personality || AI_PERSONALITIES[botIdx % AI_PERSONALITIES.length],
          coins: 0,
          cards: [],
          eliminated: false
        });
      }
    });
  } else if (botRosterOrFlag === true) {
    let botIdx = 0;
    for (let seatId = 1; seatId <= 5; seatId++) {
      if (!players.some(p => p.id === seatId)) {
        players.push({
          id: seatId,
          name: `Bot ${seatId}`,
          avatarId: String(seatId),
          isHuman: false,
          isOut: false,
          connected: true,
          personality: AI_PERSONALITIES[botIdx % AI_PERSONALITIES.length],
          coins: 0,
          cards: [],
          eliminated: false
        });
        botIdx++;
      }
    }
  }

  players.sort((a, b) => a.id - b.id);
  return players;
}

export class MultiplayerMatch {
  constructor(room, io) {
    this.room = room;
    this.io = io; // { sendToSeat, broadcast, onMatchFinished }
    this.state = {
      matchId: (room.lastMatchId || 0) + 1,
      deck: createShuffledDeck(),
      players: createRoomPlayers(room.seats, room.bots ?? room.fillWithBots),
      turnIndex: 0,
      turnNumber: 1,
      matchOver: false,
      winnerId: null,
      logs: [],
      statsBySeat: {},
      podBadges: {},
      turnAction: null,
      targetMark: null
    };
    this.state.players.forEach(p => {
      this.state.statsBySeat[p.id] = { humanChallengesWon: 0, humanChallengesLost: 0 };
    });

    this.cancelled = false;
    this.delayScale = typeof room.delayScale === 'number' ? room.delayScale : 1.0;
    this.pendingPrompts = new Map(); // seatId -> { kind, resolve, timeoutId, meta }
    this.disconnectAutopilotTimers = new Map(); // seatId -> timeoutId
    this.lastBanner = null;
    this.lastSpotlight = { active: false };
  }

  scaleMs(ms) {
    return Math.max(10, Math.round(ms * this.delayScale));
  }

  cancel() {
    this.cancelled = true;
    for (const tid of this.disconnectAutopilotTimers.values()) {
      clearTimeout(tid);
    }
    this.disconnectAutopilotTimers.clear();
    for (const pending of this.pendingPrompts.values()) {
      clearTimeout(pending.timeoutId);
      pending.reject?.(new Error('MATCH_CANCELLED'));
    }
    this.pendingPrompts.clear();
  }

  getPlayer(id) {
    return this.state.players.find(p => p.id === id);
  }

  delay(ms) {
    return new Promise((resolve, reject) => {
      setTimeout(() => {
        if (this.cancelled) reject(new Error('MATCH_CANCELLED'));
        else resolve();
      }, this.scaleMs(ms));
    });
  }

  syncAllSeats() {
    for (const seat of this.room.seats) {
      this.io.sendToSeat(seat.seatId, SERVER_MSG.STATE_SYNC, {
        state: sanitizeStateForViewer(this.state, seat.seatId),
        mySeatId: seat.seatId
      });
    }
  }

  clearDisconnectTimer(seatId) {
    const tid = this.disconnectAutopilotTimers.get(seatId);
    if (tid) {
      clearTimeout(tid);
      this.disconnectAutopilotTimers.delete(seatId);
    }
  }

  syncSeat(seatId) {
    this.clearDisconnectTimer(seatId);
    this.io.sendToSeat(seatId, SERVER_MSG.STATE_SYNC, {
      state: sanitizeStateForViewer(this.state, seatId),
      mySeatId: seatId
    });
    if (this.lastBanner) {
      this.io.sendToSeat(seatId, SERVER_MSG.BANNER_UPDATE, this.lastBanner);
    }
    if (this.lastSpotlight?.active) {
      this.io.sendToSeat(seatId, SERVER_MSG.SPOTLIGHT_STATE, this.lastSpotlight);
    }
    const pending = this.pendingPrompts.get(seatId);
    if (pending && pending.replayPayload) {
      this.io.sendToSeat(seatId, pending.replayType, pending.replayPayload);
    }
  }

  setBanner(banner) {
    this.lastBanner = { visible: true, ...banner };
    this.io.broadcast(SERVER_MSG.BANNER_UPDATE, this.lastBanner);
  }

  emitFx(fx, data = {}) {
    this.io.broadcast(SERVER_MSG.FX_EVENT, { fx, ...data });
  }

  addLog(text, type = 'info') {
    this.state.logs.unshift({ turn: this.state.turnNumber, text, type });
  }

  setSpotlight(payload) {
    this.lastSpotlight = payload;
    this.io.broadcast(SERVER_MSG.SPOTLIGHT_STATE, payload);
  }

  setPodBadge(playerId, type, text) {
    this.state.podBadges[playerId] = { type, text };
    this.syncAllSeats();
  }

  clearPodBadges() {
    this.state.podBadges = {};
    this.state.targetMark = null;
    this.state.turnAction = null;
    this.syncAllSeats();
  }

  setTurnAction(actor, text, tone) {
    this.state.turnAction = actor ? { actorId: actor.id, text, tone } : null;
    this.syncAllSeats();
  }

  resolvePromptWithAutopilot(seatId) {
    const pending = this.pendingPrompts.get(seatId);
    if (!pending) return;
    const value = pending.autopilotFn ? pending.autopilotFn() : pending.fallbackFn();
    pending.finish(value);
  }

  handlePlayerDisconnected(seatId) {
    if (!this.pendingPrompts.has(seatId)) return;
    this.clearDisconnectTimer(seatId);

    const tid = setTimeout(() => {
      this.disconnectAutopilotTimers.delete(seatId);
      if (this.cancelled) return;
      const p = this.getPlayer(seatId);
      if (p && (!p.connected || !p.isHuman)) {
        this.resolvePromptWithAutopilot(seatId);
      }
    }, this.scaleMs(1500));
    this.disconnectAutopilotTimers.set(seatId, tid);
  }

  handlePlayerLeft(seatId) {
    this.clearDisconnectTimer(seatId);
    this.resolvePromptWithAutopilot(seatId);
  }

  awaitSeatPrompt(seatId, kind, msgType, payload, timeoutMs, fallbackFn, validatorFn, autopilotFn = null) {
    return new Promise((resolve, reject) => {
      if (this.cancelled) {
        reject(new Error('MATCH_CANCELLED'));
        return;
      }

      const deadlineMs = timeoutMs;
      const replayPayload = { ...payload, deadlineMs };

      const finish = value => {
        const current = this.pendingPrompts.get(seatId);
        if (!current || current.kind !== kind) return;
        this.clearDisconnectTimer(seatId);
        clearTimeout(current.timeoutId);
        this.pendingPrompts.delete(seatId);
        this.io.sendToSeat(seatId, SERVER_MSG.CLEAR_PROMPT, {});
        resolve(value);
      };

      const timeoutId = setTimeout(() => {
        finish(fallbackFn());
      }, timeoutMs);

      this.pendingPrompts.set(seatId, {
        kind,
        replayType: msgType,
        replayPayload,
        fallbackFn,
        autopilotFn,
        validatorFn,
        finish,
        reject,
        timeoutId
      });

      this.io.sendToSeat(seatId, msgType, replayPayload);
    });
  }

  handleInput(seatId, msg) {
    const pending = this.pendingPrompts.get(seatId);
    if (!pending) return;

    const validated = pending.validatorFn(msg);
    if (validated !== null) {
      pending.finish(validated);
    } else {
      this.io.sendToSeat(seatId, SERVER_MSG.ERROR, { message: 'Invalid action or target.' });
    }
  }

  async start() {
    this.room.lastMatchId = this.state.matchId;
    this.setBanner({ icon: '🃏', phase: 'SETUP', main: 'Dealing Cards', sub: '2 cards each', tone: 'neutral' });
    this.addLog(`New ${this.state.players.length}-player online Coup match started (15-card deck).`, 'info');
    this.syncAllSeats();

    try {
      await this.delay(1000);
      const dealOrder = this.state.players.map(p => p.id);

      for (let round = 0; round < 2; round++) {
        for (const pid of dealOrder) {
          const p = this.getPlayer(pid);
          const role = this.state.deck.pop();
          p.cards.push({ role, alive: true, revealed: false, ownerVisible: false });
          this.emitFx('FLY_CARD', { fromId: 'center', toId: pid });
          this.syncAllSeats();
          await this.delay(630);
        }
      }
      await this.delay(1350);

      const isTwoPlayer = this.state.players.length === 2;
      this.setBanner({
        icon: '🪙',
        phase: 'SETUP',
        main: 'Starting Coins',
        sub: isTwoPlayer ? '1 coin P1, 2 coins P2' : '2 coins each',
        tone: 'income'
      });
      for (let idx = 0; idx < this.state.players.length; idx++) {
        const p = this.state.players[idx];
        const startCoins = getStartingCoinsForSeat(idx, this.state.players.length, 0);
        this.emitFx('FLY_COIN', { fromId: 'center', toId: p.id, count: startCoins });
        p.coins = startCoins;
        this.syncAllSeats();
        this.emitFx('BUMP_COIN', { playerId: p.id });
        await this.delay(780);
      }
      await this.delay(1400);

      // Reveal each human player's own cards only to themselves
      this.state.players.forEach(p => {
        if (p.isHuman) p.cards.forEach(c => (c.ownerVisible = true));
      });
      this.emitFx('SFX', { sound: 'flip' });
      this.syncAllSeats();
      await this.delay(1500);

      while (!this.state.matchOver && !this.cancelled) {
        await this.executeTurn();
      }

      if (!this.cancelled && this.state.matchOver) {
        this.handleMatchOver();
      }
    } catch (err) {
      if (err.message !== 'MATCH_CANCELLED') {
        console.error(`Room ${this.room.code} match error:`, err);
      }
    }
  }

  async promptTurnAction(actor) {
    if (!actor.isHuman || !actor.connected) {
      this.emitFx('TIMER_RING', { playerId: actor.id, durationMs: 0 });
      await this.delay(1900 + Math.random() * 500);
      if (!actor.isHuman || !actor.connected) {
        this.emitFx('STOP_TIMER');
        return aiChooseAction(actor, this.state);
      }
      this.emitFx('STOP_TIMER');
    }

    return this.awaitSeatPrompt(
      actor.id,
      'TURN_ACTION',
      SERVER_MSG.PROMPT_TURN_ACTION,
      {},
      22000,
      () => {
        if (actor.coins >= MANDATORY_RAID_COINS) {
          return { type: 'RAID', targetId: aiChooseBestTarget(actor, 'RAID', this.state) };
        }
        return { type: 'INCOME' };
      },
      msg => {
        if (msg.type !== 'TURN_ACTION') return null;
        const act = msg.actionType || msg.actType || msg.moveType || msg.action;
        const type = typeof act === 'string' ? act : msg.action?.type;
        const targetId = typeof msg.targetId === 'number' ? msg.targetId : msg.action?.targetId;

        if (actor.coins >= MANDATORY_RAID_COINS && type !== 'RAID') return null;
        if (['INCOME', 'FOREIGN_AID', 'TAX', 'EXCHANGE'].includes(type)) {
          return { type };
        }
        if (['STEAL', 'ASSASSINATE', 'RAID'].includes(type)) {
          if (type === 'ASSASSINATE' && actor.coins < ACTION_COSTS.ASSASSINATE) return null;
          if (type === 'RAID' && actor.coins < ACTION_COSTS.RAID) return null;
          const eligible = getEligibleTargets(actor.id, type, this.state);
          if (!eligible.some(p => p.id === targetId)) return null;
          return { type, targetId };
        }
        return null;
      },
      () => aiChooseAction(actor, this.state)
    );
  }

  decideAiReaction(player, { isBlockWindow, claimedRole, canBlockRoles, target }) {
    const isTarget = target && target.id === player.id;
    if (isBlockWindow) {
      const isFatal = Boolean(isTarget && canBlockRoles.includes('COUNTESS'));
      const blockRole = aiDecideBlock(player, canBlockRoles, isFatal, this.state);
      if (blockRole) return { decision: 'BLOCK', role: blockRole };
    } else if (claimedRole) {
      const isFatal = Boolean(isTarget && claimedRole === 'SHADOW');
      const lastCardDanger = isFatal && getAliveCards(player).length === 1;
      if (aiDecideChallenge(player, claimedRole, isTarget, lastCardDanger, this.state)) {
        return { decision: 'CHALLENGE' };
      }
    }
    return { decision: 'PASS' };
  }

  async runReactionWindow({
    actor,
    target = null,
    claimedRole = null,
    canBlockRoles = [],
    anyoneCanBlock = false,
    promptBuilder
  }) {
    const isBlockWindow = canBlockRoles.length > 0 && !claimedRole;
    const responders = isBlockWindow && !anyoneCanBlock
      ? (target && !target.eliminated && target.id !== actor.id ? [target] : [])
      : getLivingPlayers(this.state).filter(p => p.id !== actor.id);

    if (responders.length === 0) return { outcome: 'PASS' };

    const humanResponders = responders.filter(p => p.isHuman && p.connected !== false);
    const aiResponders = responders.filter(p => !p.isHuman || p.connected === false);

    const aiPlans = aiResponders.map(ai => ({
      ai,
      ...this.decideAiReaction(ai, { isBlockWindow, claimedRole, canBlockRoles, target })
    }));

    // If all responders are AI, stagger them like solo mode
    if (humanResponders.length === 0) {
      for (const plan of aiPlans) {
        await this.delay(1650 + Math.random() * 650);
        if (plan.decision === 'CHALLENGE') {
          this.emitFx('SFX', { sound: 'challenge' });
          this.setPodBadge(plan.ai.id, 'challenge', '👎 Challenge');
          await this.delay(1700);
          return { outcome: 'CHALLENGE', challenger: plan.ai };
        }
        if (plan.decision === 'BLOCK') {
          return { outcome: 'BLOCK', blocker: plan.ai, blockRole: plan.role };
        }
        this.emitFx('SFX', { sound: 'pass' });
        this.setPodBadge(plan.ai.id, 'pass', '👍 Pass');
      }
      await this.delay(1400);
      return { outcome: 'PASS' };
    }

    // Mixed / all-human single-purpose race: first Challenge (or Block in a block window) claims the lock immediately
    return new Promise((resolve, reject) => {
      if (this.cancelled) {
        reject(new Error('MATCH_CANCELLED'));
        return;
      }

      let settled = false;
      const passedSeats = new Set();
      const timeoutIds = [];

      const cleanup = () => {
        timeoutIds.forEach(clearTimeout);
        for (const h of humanResponders) {
          const p = this.pendingPrompts.get(h.id);
          if (p && p.kind === 'REACTION') {
            clearTimeout(p.timeoutId);
            this.pendingPrompts.delete(h.id);
            this.io.sendToSeat(h.id, SERVER_MSG.CLEAR_PROMPT, {});
          }
        }
      };

      const finish = (result, visualDelayMs = 0) => {
        if (settled) return;
        settled = true;
        cleanup();
        if (visualDelayMs > 0) {
          const tid = setTimeout(() => {
            if (!this.cancelled) resolve(result);
          }, this.scaleMs(visualDelayMs));
          timeoutIds.push(tid);
        } else {
          resolve(result);
        }
      };

      const maybeAllPassed = () => {
        if (!settled && passedSeats.size >= responders.length) {
          finish({ outcome: 'PASS' }, 1100);
        }
      };

      // Schedule AI staggered reactions
      aiPlans.forEach((plan, index) => {
        const delayMs = this.scaleMs(1500 + index * 1150 + Math.random() * 500);
        const tid = setTimeout(() => {
          if (settled || this.cancelled) return;
          if (plan.decision === 'CHALLENGE') {
            this.emitFx('SFX', { sound: 'challenge' });
            this.setPodBadge(plan.ai.id, 'challenge', '👎 Challenge');
            finish({ outcome: 'CHALLENGE', challenger: plan.ai }, 1450);
          } else if (plan.decision === 'BLOCK') {
            finish({ outcome: 'BLOCK', blocker: plan.ai, blockRole: plan.role });
          } else {
            this.emitFx('SFX', { sound: 'pass' });
            this.setPodBadge(plan.ai.id, 'pass', '👍 Pass');
            passedSeats.add(plan.ai.id);
            maybeAllPassed();
          }
        }, delayMs);
        timeoutIds.push(tid);
      });

      // Send reaction prompts to eligible human responders
      humanResponders.forEach(human => {
        const isTarget = target && target.id === human.id;
        const canBlock = isBlockWindow && (anyoneCanBlock || isTarget);
        const canChallenge = Boolean(claimedRole);
        const promptText = promptBuilder(human, isTarget);

        this.awaitSeatPrompt(
          human.id,
          'REACTION',
          SERVER_MSG.PROMPT_REACTION,
          { promptText, canChallenge, canBlock, blockRoles: canBlock ? canBlockRoles : [] },
          17000,
          () => ({ decision: 'PASS' }),
          msg => {
            if (msg.type !== 'REACTION') return null;
            if (msg.decision === 'PASS') return { decision: 'PASS' };
            if (msg.decision === 'CHALLENGE' && canChallenge) return { decision: 'CHALLENGE' };
            if (msg.decision === 'BLOCK' && canBlock && canBlockRoles.includes(msg.role)) {
              return { decision: 'BLOCK', role: msg.role };
            }
            return null;
          },
          () => this.decideAiReaction(human, { isBlockWindow, claimedRole, canBlockRoles, target })
        )
          .then(choice => {
            if (settled) return;
            if (choice.decision === 'CHALLENGE') {
              this.emitFx('SFX', { sound: 'challenge' });
              this.setPodBadge(human.id, 'challenge', '👎 Challenge');
              finish({ outcome: 'CHALLENGE', challenger: human }, 1250);
            } else if (choice.decision === 'BLOCK') {
              finish({ outcome: 'BLOCK', blocker: human, blockRole: choice.role });
            } else {
              this.emitFx('SFX', { sound: 'pass' });
              this.setPodBadge(human.id, 'pass', '👍 Pass');
              passedSeats.add(human.id);
              maybeAllPassed();
            }
          })
          .catch(() => {});
      });
    });
  }

  async runChallengeSpotlight(challenger, defender, claimedRole, contextLabel) {
    this.emitFx('SFX', { sound: 'challenge' });
    this.setBanner({
      icon: '⚔️',
      phase: 'CHALLENGE',
      main: `${challenger.name} vs ${defender.name}`,
      sub: `${ROLES[claimedRole].name} (${contextLabel})`,
      tone: 'challenge'
    });
    this.addLog(
      `${challenger.name} CHALLENGED ${defender.name} for ${ROLES[claimedRole].name} (${contextLabel}).`,
      'challenge'
    );
    this.syncAllSeats();

    const matchingIndex = defender.cards.findIndex(c => c.alive && c.role === claimedRole);
    const hasCard = matchingIndex !== -1;

    this.setSpotlight({
      active: true,
      mode: 'CHALLENGE',
      challengerId: challenger.id,
      challengerName: challenger.name,
      defenderId: defender.id,
      defenderName: defender.name,
      claimedRole,
      contextLabel,
      revealIdx: -1,
      revealedRole: null,
      showWinStamp: false,
      cardsMeta: defender.cards.map(c => ({ alive: c.alive, role: c.alive ? null : c.role }))
    });

    await this.delay(2600);

    if (hasCard) {
      this.emitFx('SFX', { sound: 'winReveal' });
      this.setSpotlight({
        active: true,
        mode: 'CHALLENGE',
        challengerId: challenger.id,
        challengerName: challenger.name,
        defenderId: defender.id,
        defenderName: defender.name,
        claimedRole,
        contextLabel,
        revealIdx: matchingIndex,
        revealedRole: defender.cards[matchingIndex].role,
        showWinStamp: true,
        cardsMeta: defender.cards.map((c, idx) => ({
          alive: c.alive,
          role: !c.alive || idx === matchingIndex ? c.role : null
        }))
      });

      this.addLog(`${defender.name} proved ${ROLES[claimedRole].name}! ${challenger.name} loses the challenge.`, 'win');
      this.state.statsBySeat[challenger.id].humanChallengesLost++;
      this.state.statsBySeat[defender.id].humanChallengesWon++;
      this.syncAllSeats();

      await this.delay(2750);
      this.setSpotlight({ active: false });

      this.setBanner({
        icon: '🔄',
        phase: 'PROVED',
        main: `${defender.name} proved ${ROLES[claimedRole].name}`,
        sub: `${challenger.name} loses 1 card`,
        tone: 'neutral'
      });
      this.emitFx('FLY_CARD', { fromId: defender.id, toId: 'center' });
      const oldRole = defender.cards[matchingIndex].role;
      this.state.deck.push(oldRole);
      this.state.deck = shuffleArray(this.state.deck);
      await this.delay(1400);
      this.emitFx('SHUFFLE_DECK');

      const newRole = this.state.deck.pop();
      defender.cards[matchingIndex] = {
        role: newRole,
        alive: true,
        revealed: false,
        ownerVisible: defender.isHuman
      };
      this.emitFx('FLY_CARD', { fromId: 'center', toId: defender.id });
      this.syncAllSeats();
      await this.delay(2150);

      await this.terminateOneCard(challenger, `${challenger.name} loses challenge`, `Against ${defender.name}`);
      return true;
    }

    this.addLog(`${defender.name} was BLUFFING ${ROLES[claimedRole].name}!`, 'loss');
    this.state.statsBySeat[challenger.id].humanChallengesWon++;
    this.state.statsBySeat[defender.id].humanChallengesLost++;
    this.setSpotlight({ active: false });

    await this.terminateOneCard(defender, `${defender.name} caught bluffing`, `No ${ROLES[claimedRole].name}`);
    return false;
  }

  async terminateOneCard(victim, headline, subline) {
    if (victim.eliminated) return;
    const aliveIndices = victim.cards.map((c, idx) => (c.alive ? idx : -1)).filter(idx => idx !== -1);
    if (aliveIndices.length === 0) return;

    let chosenIdx = aliveIndices[0];

    if (victim.isHuman && victim.connected !== false && aliveIndices.length > 1) {
      this.setSpotlight({
        active: true,
        mode: 'TERMINATE_WAIT',
        victimId: victim.id,
        victimName: victim.name,
        headline,
        subline,
        cardsMeta: victim.cards.map(c => ({ alive: c.alive, role: c.alive ? null : c.role }))
      });

      chosenIdx = await this.awaitSeatPrompt(
        victim.id,
        'SACRIFICE',
        SERVER_MSG.PROMPT_SACRIFICE,
        {
          headline,
          subline,
          cards: victim.cards.map(c => ({ alive: c.alive, role: c.role }))
        },
        25000,
        () => aliveIndices[0],
        msg => {
          if (msg.type !== 'SACRIFICE_CHOICE') return null;
          return aliveIndices.includes(msg.cardIndex) ? msg.cardIndex : null;
        },
        () => aiChooseCardToLose(victim, aliveIndices)
      );
    } else {
      if ((!victim.isHuman || victim.connected === false) && aliveIndices.length > 1) {
        chosenIdx = aiChooseCardToLose(victim, aliveIndices);
      }

      this.setSpotlight({
        active: true,
        mode: 'TERMINATE_WAIT',
        victimId: victim.id,
        victimName: victim.name,
        headline,
        subline,
        cardsMeta: victim.cards.map(c => ({ alive: c.alive, role: c.alive ? null : c.role }))
      });
      await this.delay(2450);
    }

    victim.cards[chosenIdx].alive = false;
    victim.cards[chosenIdx].revealed = true;
    victim.cards[chosenIdx].ownerVisible = true;

    this.emitFx('SFX', { sound: 'flip' });
    this.setSpotlight({
      active: true,
      mode: 'TERMINATE_SLAM',
      victimId: victim.id,
      victimName: victim.name,
      headline,
      chosenIdx,
      lostRole: victim.cards[chosenIdx].role,
      cardsMeta: victim.cards.map((c, idx) => ({
        alive: c.alive,
        role: !c.alive || idx === chosenIdx ? c.role : null
      }))
    });

    setTimeout(() => {
      if (!this.cancelled) {
        this.emitFx('SFX', { sound: 'slam' });
        this.emitFx('SHAKE_ARENA');
      }
    }, 140);

    this.addLog(`${victim.name} terminated ${ROLES[victim.cards[chosenIdx].role].name}.`, 'loss');
    if (getAliveCards(victim).length === 0) {
      victim.eliminated = true;
      if (victim.coins > 0) {
        const returnedCoins = victim.coins;
        victim.coins = 0;
        this.emitFx('FLY_COIN', { fromId: victim.id, toId: 'center', count: returnedCoins });
        this.addLog(`${victim.name} has been ELIMINATED (${returnedCoins} coins returned to treasury)!`, 'elim');
      } else {
        this.addLog(`${victim.name} has been ELIMINATED!`, 'elim');
      }
    }

    this.syncAllSeats();
    await this.delay(2750);
    this.setSpotlight({ active: false });
    await this.delay(2150);
  }

  async runExchangeFlow(actor) {
    this.setBanner({
      icon: '✨',
      phase: 'EXCHANGE',
      main: `${actor.name} → Exchange`,
      sub: 'Drawing 2 cards...',
      tone: 'exchange'
    });

    const drawn = [this.state.deck.pop(), this.state.deck.pop()].filter(Boolean);
    this.emitFx('FLY_CARD', { fromId: 'center', toId: actor.id });
    await this.delay(630);
    this.emitFx('FLY_CARD', { fromId: 'center', toId: actor.id });
    this.syncAllSeats();
    await this.delay(1700);

    const aliveIndices = actor.cards.map((c, idx) => (c.alive ? idx : -1)).filter(idx => idx !== -1);
    const keepCount = aliveIndices.length;
    const handRoles = aliveIndices.map(i => actor.cards[i].role);
    const pool = [...handRoles, ...drawn];

    let keptRoles = [];
    let returnedRoles = [];

    if (actor.isHuman && actor.connected !== false) {
      this.setBanner({
        icon: '✨',
        phase: 'EXCHANGE',
        main: `${actor.name} → Exchange`,
        sub: 'Choosing cards...',
        tone: 'exchange'
      });

      const keepIndices = await this.awaitSeatPrompt(
        actor.id,
        'EXCHANGE',
        SERVER_MSG.PROMPT_EXCHANGE,
        { pool, handCount: handRoles.length, keepCount },
        25000,
        () => Array.from({ length: keepCount }, (_, i) => i),
        msg => {
          if (msg.type !== 'EXCHANGE_CHOICE' || !Array.isArray(msg.keepIndices)) return null;
          const unique = [...new Set(msg.keepIndices)].filter(
            idx => Number.isInteger(idx) && idx >= 0 && idx < pool.length
          );
          return unique.length === keepCount ? unique : null;
        },
        () => {
          const ranked = aiRankExchangePool(actor, pool);
          const indices = [];
          for (const role of ranked.slice(0, keepCount)) {
            const idx = pool.findIndex((r, i) => r === role && !indices.includes(i));
            if (idx !== -1) indices.push(idx);
          }
          return indices;
        }
      );

      const keepSet = new Set(keepIndices);
      pool.forEach((roleId, idx) => {
        if (keepSet.has(idx)) keptRoles.push(roleId);
        else returnedRoles.push(roleId);
      });
    } else {
      this.setBanner({
        icon: '✨',
        phase: 'EXCHANGE',
        main: `${actor.name} → Exchange`,
        sub: 'Choosing cards...',
        tone: 'exchange'
      });
      await this.delay(2300);
      const ranked = aiRankExchangePool(actor, pool);
      keptRoles = ranked.slice(0, keepCount);
      returnedRoles = ranked.slice(keepCount);
    }

    aliveIndices.forEach((slotIdx, i) => {
      actor.cards[slotIdx] = {
        role: keptRoles[i],
        alive: true,
        revealed: false,
        ownerVisible: actor.isHuman
      };
    });

    returnedRoles.forEach(r => this.state.deck.push(r));
    this.state.deck = shuffleArray(this.state.deck);

    this.emitFx('FLY_CARD', { fromId: actor.id, toId: 'center' });
    await this.delay(630);
    this.emitFx('FLY_CARD', { fromId: actor.id, toId: 'center' });
    await this.delay(1100);
    this.emitFx('SHUFFLE_DECK');
    this.addLog(`${actor.name} exchanged 2 cards with the center deck.`, 'action');
    this.syncAllSeats();
    await this.delay(1850);
  }

  /** Broadcast an action's callout, seat badge, banner, optional target marker, and log line. */
  announceAction(actor, pres, target = null, logTone = 'action') {
    this.emitFx('ACTION_CALLOUT', pres.callout);
    this.setTurnAction(actor, pres.podText, pres.callout.tone);
    this.setBanner(pres.banner);
    if (target && pres.targetLabel) {
      this.state.targetMark = { playerId: target.id, label: pres.targetLabel };
    }
    this.addLog(pres.logText, logTone);
  }

  /** Fly coins from treasury to `actor`, credit balance, sync seats, and wait for animation. */
  async awardTreasuryCoins(actor, amount, { logText = null, flyMs = 1700, settleMs = 1400 } = {}) {
    this.emitFx('FLY_COIN', { fromId: 'center', toId: actor.id, count: amount });
    await this.delay(flyMs);
    actor.coins += amount;
    if (logText) this.addLog(logText, 'action');
    this.syncAllSeats();
    this.emitFx('BUMP_COIN', { playerId: actor.id });
    await this.delay(settleMs);
  }

  async resolveBlockAttempt(blocker, blockRole, blockContextText, originalActor) {
    this.emitFx('SFX', { sound: 'block' });
    const pres = buildBlockPresentation(blocker, blockRole, blockContextText, originalActor);
    this.emitFx('ACTION_CALLOUT', pres.callout);
    this.state.podBadges = {};
    this.setPodBadge(blocker.id, 'block', pres.podText);
    this.setBanner(pres.banner);
    this.addLog(pres.logText, 'block');

    await this.delay(2950);

    const res = await this.runReactionWindow({
      actor: blocker,
      claimedRole: blockRole,
      canBlockRoles: [],
      promptBuilder: () => pres.promptText
    });

    if (res.outcome === 'CHALLENGE') {
      return await this.runChallengeSpotlight(res.challenger, blocker, blockRole, blockContextText);
    }

    this.addLog(`Block by ${blocker.name} accepted.`, 'block');
    this.syncAllSeats();
    await this.delay(1450);
    return true;
  }

  async resolveTargetedAttackReaction({
    actor,
    target,
    claimedRole,
    challengeLabel,
    blockRoles,
    blockContextText,
    challengePromptBuilder,
    blockPrompt,
    blockBannerSub
  }) {
    const challengeRes = await this.runReactionWindow({
      actor,
      target,
      claimedRole,
      canBlockRoles: [],
      anyoneCanBlock: false,
      promptBuilder: challengePromptBuilder
    });

    let proceeds = true;
    let blocked = false;

    if (challengeRes.outcome === 'CHALLENGE') {
      proceeds = await this.runChallengeSpotlight(challengeRes.challenger, actor, claimedRole, challengeLabel);
    }

    if (proceeds && !checkVictory(this.state) && !target.eliminated) {
      this.state.podBadges = {};
      this.setBanner({
        icon: ROLES[claimedRole].icon,
        phase: '2/2 BLOCK?',
        main: `${actor.name} → ${challengeLabel} → ${target.name}`,
        sub: blockBannerSub,
        tone: claimedRole === 'SHADOW' ? 'assassinate' : 'steal'
      });
      this.syncAllSeats();
      await this.delay(950);

      const blockRes = await this.runReactionWindow({
        actor,
        target,
        claimedRole: null,
        canBlockRoles: blockRoles,
        anyoneCanBlock: false,
        promptBuilder: () => blockPrompt
      });

      if (blockRes.outcome === 'BLOCK') {
        blocked = await this.resolveBlockAttempt(blockRes.blocker, blockRes.blockRole, blockContextText, actor);
      }
    }

    return { proceeds, blocked };
  }

  async executeTurn() {
    if (checkVictory(this.state)) return;

    while (this.state.players[this.state.turnIndex].eliminated) {
      this.state.turnIndex = (this.state.turnIndex + 1) % this.state.players.length;
    }

    const actor = this.state.players[this.state.turnIndex];
    this.clearPodBadges();
    this.emitFx('TURN_ARROW', { toPlayerId: actor.id });

    this.setBanner({
      icon: '🎯',
      phase: 'TURN',
      main: `${actor.name}'s Turn`,
      sub: actor.isHuman ? 'Pick an action' : 'Choosing...',
      tone: 'neutral'
    });

    const action = await this.promptTurnAction(actor);

    switch (action.type) {
      case 'INCOME': {
        this.announceAction(actor, buildActionPresentation('INCOME', actor));
        this.syncAllSeats();
        await this.delay(2200);
        await this.awardTreasuryCoins(actor, 1, { flyMs: 1650 });
        break;
      }

      case 'RAID': {
        const target = this.getPlayer(action.targetId);
        const pres = buildActionPresentation('RAID', actor, target);
        actor.coins -= 7;
        this.announceAction(actor, pres, target, 'attack');
        this.syncAllSeats();
        this.emitFx('BUMP_COIN', { playerId: actor.id });
        this.emitFx('FLY_COIN', { fromId: actor.id, toId: 'center', count: 4 });
        await this.delay(3100);
        await this.terminateOneCard(target, `${target.name} RAIDED`, `By ${actor.name} (-7 🪙)`);
        break;
      }

      case 'FOREIGN_AID': {
        const pres = buildActionPresentation('FOREIGN_AID', actor);
        this.announceAction(actor, pres);
        this.syncAllSeats();
        await this.delay(2950);

        const res = await this.runReactionWindow({
          actor,
          canBlockRoles: ['BARON'],
          anyoneCanBlock: true,
          promptBuilder: () => pres.promptText
        });

        let blocked = false;
        if (res.outcome === 'BLOCK') {
          blocked = await this.resolveBlockAttempt(res.blocker, 'BARON', 'Block Foreign Aid', actor);
        }

        if (!blocked && !checkVictory(this.state) && !actor.eliminated) {
          await this.awardTreasuryCoins(actor, 2, {
            logText: `${actor.name} gained +2 coins from Foreign Aid.`
          });
        }
        break;
      }

      case 'TAX': {
        const pres = buildActionPresentation('TAX', actor);
        this.announceAction(actor, pres);
        this.syncAllSeats();
        await this.delay(2950);

        const res = await this.runReactionWindow({
          actor,
          claimedRole: 'BARON',
          promptBuilder: () => pres.promptText
        });

        let proceeds = true;
        if (res.outcome === 'CHALLENGE') {
          proceeds = await this.runChallengeSpotlight(res.challenger, actor, 'BARON', 'Tax +3');
        }

        if (proceeds && !checkVictory(this.state) && !actor.eliminated) {
          await this.awardTreasuryCoins(actor, 3, {
            logText: `${actor.name} collected +3 coins from Tax.`
          });
        }
        break;
      }

      case 'EXCHANGE': {
        const pres = buildActionPresentation('EXCHANGE', actor);
        this.announceAction(actor, pres);
        this.syncAllSeats();
        await this.delay(2950);

        const res = await this.runReactionWindow({
          actor,
          claimedRole: 'MAGICIAN',
          promptBuilder: () => pres.promptText
        });

        let proceeds = true;
        if (res.outcome === 'CHALLENGE') {
          proceeds = await this.runChallengeSpotlight(res.challenger, actor, 'MAGICIAN', 'Exchange');
        }

        if (proceeds && !checkVictory(this.state) && !actor.eliminated) {
          await this.runExchangeFlow(actor);
        }
        break;
      }

      case 'STEAL': {
        const target = this.getPlayer(action.targetId);
        const pres = buildActionPresentation('STEAL', actor, target);
        const cfg = pres.reactionConfig;
        this.announceAction(actor, pres, target, 'attack');
        this.syncAllSeats();
        await this.delay(2950);

        const { proceeds, blocked } = await this.resolveTargetedAttackReaction({
          actor,
          target,
          claimedRole: cfg.claimedRole,
          challengeLabel: cfg.challengeLabel,
          blockRoles: cfg.blockRoles,
          blockContextText: cfg.blockContextText,
          challengePromptBuilder: (_, isTarget) => cfg.promptForChallenge(isTarget),
          blockPrompt: cfg.blockPrompt,
          blockBannerSub: cfg.blockBannerSub
        });

        if (proceeds && !blocked && !checkVictory(this.state) && !actor.eliminated && !target.eliminated) {
          const stolen = calculateStealAmount(target);
          if (stolen > 0) {
            this.emitFx('FLY_COIN', { fromId: target.id, toId: actor.id, count: stolen });
            await this.delay(1700);
            target.coins -= stolen;
            actor.coins += stolen;
            this.addLog(`${actor.name} stole ${stolen} coin${stolen > 1 ? 's' : ''} from ${target.name}.`, 'attack');
            this.syncAllSeats();
            this.emitFx('BUMP_COIN', { playerId: target.id });
            this.emitFx('BUMP_COIN', { playerId: actor.id });
          } else {
            this.addLog(`${target.name} had 0 coins to steal.`, 'info');
            this.syncAllSeats();
          }
          await this.delay(1400);
        }
        break;
      }

      case 'ASSASSINATE': {
        const target = this.getPlayer(action.targetId);
        const pres = buildActionPresentation('ASSASSINATE', actor, target);
        const cfg = pres.reactionConfig;
        actor.coins -= 3;
        this.announceAction(actor, pres, target, 'attack');
        this.syncAllSeats();
        this.emitFx('BUMP_COIN', { playerId: actor.id });
        this.emitFx('FLY_COIN', { fromId: actor.id, toId: 'center', count: 3 });
        await this.delay(2950);

        const { proceeds, blocked } = await this.resolveTargetedAttackReaction({
          actor,
          target,
          claimedRole: cfg.claimedRole,
          challengeLabel: cfg.challengeLabel,
          blockRoles: cfg.blockRoles,
          blockContextText: cfg.blockContextText,
          challengePromptBuilder: (_, isTarget) => cfg.promptForChallenge(isTarget),
          blockPrompt: cfg.blockPrompt,
          blockBannerSub: cfg.blockBannerSub
        });

        if (!proceeds) {
          if (!actor.eliminated) {
            actor.coins += 3;
            this.emitFx('FLY_COIN', { fromId: 'center', toId: actor.id, count: 3 });
            this.addLog(`3 coins refunded to ${actor.name} (Assassinate failed by challenge).`, 'info');
            this.syncAllSeats();
            this.emitFx('BUMP_COIN', { playerId: actor.id });
            await this.delay(1700);
          }
          break;
        }

        if (blocked) {
          this.addLog(`${actor.name}'s 3 coins remain spent on the blocked Assassination.`, 'info');
          this.syncAllSeats();
          break;
        }

        if (!checkVictory(this.state) && !target.eliminated) {
          await this.terminateOneCard(target, `${target.name} ASSASSINATED`, `By ${actor.name}`);
        }
        break;
      }
    }

    if (checkVictory(this.state)) return;
    advanceTurn(this.state);
  }

  handleMatchOver() {
    this.emitFx('STOP_TIMER');
    this.clearPodBadges();
    const winner = this.getPlayer(this.state.winnerId);
    if (winner) {
      winner.cards.forEach(c => {
        c.revealed = true;
        c.ownerVisible = true;
      });
    }
    this.addLog(`🏆 ${winner ? winner.name : 'Unknown'} WINS THE MATCH!`, 'win');
    this.syncAllSeats();

    this.setBanner({
      icon: '🏆',
      phase: 'GAME OVER',
      main: `${winner ? winner.name : 'Player'} Wins`,
      sub: '',
      tone: 'income'
    });

    this.io.broadcast(SERVER_MSG.MATCH_OVER, {
      winnerId: this.state.winnerId,
      winnerName: winner ? winner.name : 'Unknown'
    });
    this.io.onMatchFinished();
  }
}
