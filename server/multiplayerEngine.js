/**
 * Authoritative server-side Coup match engine for a multiplayer room.
 * Reuses pure game rules and AI logic from src/ while sanitizing private cards per viewer.
 */

import { ROLES } from '../src/config/roles.js';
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
      isHuman: p.isHuman,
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
    isHuman: true,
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
          isHuman: false,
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
          isHuman: false,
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
    this.pendingPrompts = new Map(); // seatId -> { kind, resolve, timeoutId, meta }
    this.lastBanner = null;
    this.lastSpotlight = { active: false };
  }

  cancel() {
    this.cancelled = true;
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
      }, ms);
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

  syncSeat(seatId) {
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

  handlePlayerLeft(seatId) {
    const pending = this.pendingPrompts.get(seatId);
    if (pending) {
      pending.finish(pending.fallbackFn());
    }
  }

  awaitSeatPrompt(seatId, kind, msgType, payload, timeoutMs, fallbackFn, validatorFn) {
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
    this.setBanner({ icon: '🃏', phase: 'SETUP', main: 'Dealing Cards', sub: '2 hidden roles per player (15-card deck)', tone: 'neutral' });
    this.addLog(`New ${this.state.players.length}-player online Coup match started (15-card deck).`, 'info');
    this.syncAllSeats();

    try {
      await this.delay(550);
      const dealOrder = this.state.players.map(p => p.id);

      for (let round = 0; round < 2; round++) {
        for (const pid of dealOrder) {
          const p = this.getPlayer(pid);
          const role = this.state.deck.pop();
          p.cards.push({ role, alive: true, revealed: false, ownerVisible: false });
          this.emitFx('FLY_CARD', { fromId: 'center', toId: pid });
          this.syncAllSeats();
          await this.delay(280);
        }
      }
      await this.delay(550);

      const isTwoPlayer = this.state.players.length === 2;
      this.setBanner({
        icon: '🪙',
        phase: 'SETUP',
        main: 'Starting Treasury',
        sub: isTwoPlayer ? '1 coin for 1st player, 2 for 2nd (2P rule)' : '2 gold coins per player',
        tone: 'income'
      });
      for (let idx = 0; idx < this.state.players.length; idx++) {
        const p = this.state.players[idx];
        const startCoins = getStartingCoinsForSeat(idx, this.state.players.length, 0);
        this.emitFx('FLY_COIN', { fromId: 'center', toId: p.id, count: startCoins });
        p.coins = startCoins;
        this.syncAllSeats();
        this.emitFx('BUMP_COIN', { playerId: p.id });
        await this.delay(320);
      }
      await this.delay(650);

      // Reveal each human player's own cards only to themselves
      this.state.players.forEach(p => {
        if (p.isHuman) p.cards.forEach(c => (c.ownerVisible = true));
      });
      this.emitFx('SFX', { sound: 'flip' });
      this.syncAllSeats();
      await this.delay(650);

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
    if (!actor.isHuman) {
      this.emitFx('TIMER_RING', { playerId: actor.id, durationMs: 0 });
      await this.delay(1300 + Math.random() * 400);
      this.emitFx('STOP_TIMER');
      return aiChooseAction(actor, this.state);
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
      }
    );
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

    const humanResponders = responders.filter(p => p.isHuman);
    const aiResponders = responders.filter(p => !p.isHuman);

    const aiPlans = aiResponders.map(ai => {
      const isTarget = target && target.id === ai.id;
      if (isBlockWindow) {
        const isFatal = Boolean(isTarget && canBlockRoles.includes('COUNTESS'));
        const blockRole = aiDecideBlock(ai, canBlockRoles, isFatal, this.state);
        if (blockRole) return { ai, decision: 'BLOCK', role: blockRole };
      } else if (claimedRole) {
        const isFatal = Boolean(isTarget && claimedRole === 'SHADOW');
        const lastCardDanger = isFatal && getAliveCards(ai).length === 1;
        if (aiDecideChallenge(ai, claimedRole, isTarget, lastCardDanger, this.state)) {
          return { ai, decision: 'CHALLENGE' };
        }
      }
      return { ai, decision: 'PASS' };
    });

    // If all responders are AI, stagger them like solo mode
    if (humanResponders.length === 0) {
      for (const plan of aiPlans) {
        await this.delay(850 + Math.random() * 400);
        if (plan.decision === 'CHALLENGE') {
          this.emitFx('SFX', { sound: 'challenge' });
          this.setPodBadge(plan.ai.id, 'challenge', '👎 Challenge');
          await this.delay(900);
          return { outcome: 'CHALLENGE', challenger: plan.ai };
        }
        if (plan.decision === 'BLOCK') {
          return { outcome: 'BLOCK', blocker: plan.ai, blockRole: plan.role };
        }
        this.emitFx('SFX', { sound: 'pass' });
        this.setPodBadge(plan.ai.id, 'pass', '👍 Pass');
      }
      await this.delay(650);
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
          }, visualDelayMs);
          timeoutIds.push(tid);
        } else {
          resolve(result);
        }
      };

      const maybeAllPassed = () => {
        if (!settled && passedSeats.size >= responders.length) {
          finish({ outcome: 'PASS' }, 550);
        }
      };

      // Schedule AI staggered reactions
      aiPlans.forEach((plan, index) => {
        const delayMs = 950 + index * 750 + Math.random() * 350;
        const tid = setTimeout(() => {
          if (settled || this.cancelled) return;
          if (plan.decision === 'CHALLENGE') {
            this.emitFx('SFX', { sound: 'challenge' });
            this.setPodBadge(plan.ai.id, 'challenge', '👎 Challenge');
            finish({ outcome: 'CHALLENGE', challenger: plan.ai }, 850);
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
          }
        )
          .then(choice => {
            if (settled) return;
            if (choice.decision === 'CHALLENGE') {
              this.emitFx('SFX', { sound: 'challenge' });
              this.setPodBadge(human.id, 'challenge', '👎 Challenge');
              finish({ outcome: 'CHALLENGE', challenger: human }, 750);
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
      main: `${challenger.name} challenges ${defender.name}!`,
      sub: `Checking ${defender.name} for ${ROLES[claimedRole].name} (${contextLabel})`,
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

    await this.delay(1300);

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

      await this.delay(1400);
      this.setSpotlight({ active: false });

      this.setBanner({
        icon: '🔄',
        phase: 'PROVED',
        main: `${defender.name} proved ${ROLES[claimedRole].name}`,
        sub: `Swapping card with deck • ${challenger.name} loses 1 card`,
        tone: 'neutral'
      });
      this.emitFx('FLY_CARD', { fromId: defender.id, toId: 'center' });
      const oldRole = defender.cards[matchingIndex].role;
      this.state.deck.push(oldRole);
      this.state.deck = shuffleArray(this.state.deck);
      await this.delay(650);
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
      await this.delay(1200);

      await this.terminateOneCard(challenger, `${challenger.name} loses the challenge`, `Failed challenge against ${defender.name}`);
      return true;
    }

    this.addLog(`${defender.name} was BLUFFING ${ROLES[claimedRole].name}!`, 'loss');
    this.state.statsBySeat[challenger.id].humanChallengesWon++;
    this.state.statsBySeat[defender.id].humanChallengesLost++;
    this.setSpotlight({ active: false });

    await this.terminateOneCard(defender, `${defender.name} caught bluffing!`, `Did not hold ${ROLES[claimedRole].name}`);
    return false;
  }

  async terminateOneCard(victim, headline, subline) {
    if (victim.eliminated) return;
    const aliveIndices = victim.cards.map((c, idx) => (c.alive ? idx : -1)).filter(idx => idx !== -1);
    if (aliveIndices.length === 0) return;

    let chosenIdx = aliveIndices[0];

    if (victim.isHuman && aliveIndices.length > 1) {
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
        }
      );
    } else {
      if (!victim.isHuman && aliveIndices.length > 1) {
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
      await this.delay(1300);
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
    await this.delay(1400);
    this.setSpotlight({ active: false });
    await this.delay(1100);
  }

  async runExchangeFlow(actor) {
    this.setBanner({
      icon: '✨',
      phase: 'RESOLVING',
      main: `${actor.name} → Exchange`,
      sub: 'Drawing 2 cards from center deck...',
      tone: 'exchange'
    });

    const drawn = [this.state.deck.pop(), this.state.deck.pop()].filter(Boolean);
    this.emitFx('FLY_CARD', { fromId: 'center', toId: actor.id });
    await this.delay(280);
    this.emitFx('FLY_CARD', { fromId: 'center', toId: actor.id });
    this.syncAllSeats();
    await this.delay(850);

    const aliveIndices = actor.cards.map((c, idx) => (c.alive ? idx : -1)).filter(idx => idx !== -1);
    const keepCount = aliveIndices.length;
    const handRoles = aliveIndices.map(i => actor.cards[i].role);
    const pool = [...handRoles, ...drawn];

    let keptRoles = [];
    let returnedRoles = [];

    if (actor.isHuman) {
      this.setBanner({
        icon: '✨',
        phase: 'RESOLVING',
        main: `${actor.name} → Exchange`,
        sub: 'Choosing cards to keep...',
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
        phase: 'RESOLVING',
        main: `${actor.name} → Exchange`,
        sub: 'Selecting cards to keep...',
        tone: 'exchange'
      });
      await this.delay(1200);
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
    await this.delay(280);
    this.emitFx('FLY_CARD', { fromId: actor.id, toId: 'center' });
    await this.delay(500);
    this.emitFx('SHUFFLE_DECK');
    this.addLog(`${actor.name} exchanged 2 cards with the center deck.`, 'action');
    this.syncAllSeats();
    await this.delay(850);
  }

  async resolveBlockAttempt(blocker, blockRole, blockContextText, originalActor) {
    this.emitFx('SFX', { sound: 'block' });
    const blockedActionName = blockContextText.replace(/^Block\s+/i, '');
    this.emitFx('ACTION_CALLOUT', {
      actorId: blocker.id,
      icon: '🛡️',
      title: `Block (${ROLES[blockRole].name})`,
      detail: `${blocker.name} blocks ${originalActor.name}'s ${blockedActionName}`,
      tone: 'block'
    });
    this.state.podBadges = {};
    this.setPodBadge(blocker.id, 'block', `🛡️ Block (${ROLES[blockRole].name})`);
    this.setBanner({
      icon: '🛡️',
      phase: 'BLOCK DECLARED',
      main: `${blocker.name} blocks ${originalActor.name}!`,
      sub: `Claims ${ROLES[blockRole].name} (${blockContextText}) — Challenge or Accept?`,
      tone: 'block'
    });
    this.addLog(`${blocker.name} claims ${ROLES[blockRole].name} to ${blockContextText} against ${originalActor.name}!`, 'block');

    await this.delay(1400);

    const res = await this.runReactionWindow({
      actor: blocker,
      claimedRole: blockRole,
      canBlockRoles: [],
      promptBuilder: () => `${blocker.name} claims ${ROLES[blockRole].name} to ${blockContextText}. Challenge ${blocker.name} or Accept Block?`
    });

    if (res.outcome === 'CHALLENGE') {
      return await this.runChallengeSpotlight(res.challenger, blocker, blockRole, blockContextText);
    }

    this.addLog(`Block by ${blocker.name} accepted.`, 'block');
    this.syncAllSeats();
    await this.delay(750);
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
        phase: 'STEP 2: BLOCK?',
        main: `${actor.name} → ${challengeLabel} → ${target.name}`,
        sub: blockBannerSub,
        tone: claimedRole === 'SHADOW' ? 'assassinate' : 'steal'
      });
      this.syncAllSeats();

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
      phase: actor.isHuman ? 'PLAYER TURN' : 'BOT TURN',
      main: `${actor.name}'s Turn`,
      sub: actor.isHuman ? 'Waiting for player move...' : 'Thinking of a move...',
      tone: 'neutral'
    });

    const action = await this.promptTurnAction(actor);

    switch (action.type) {
      case 'INCOME': {
        this.emitFx('ACTION_CALLOUT', {
          actorId: actor.id,
          icon: '🪙',
          title: 'Income +1',
          detail: `${actor.name} takes 1 coin (Safe)`,
          tone: 'income'
        });
        this.setTurnAction(actor, '🪙 Income +1', 'income');
        this.setBanner({
          icon: '🪙',
          phase: 'SAFE ACTION',
          main: `${actor.name} → Income (+1)`,
          sub: 'Unblockable & cannot be challenged',
          tone: 'income'
        });
        this.addLog(`${actor.name} takes Income (+1 coin).`, 'action');
        this.syncAllSeats();
        await this.delay(950);
        this.emitFx('FLY_COIN', { fromId: 'center', toId: actor.id, count: 1 });
        await this.delay(850);
        actor.coins += 1;
        this.syncAllSeats();
        this.emitFx('BUMP_COIN', { playerId: actor.id });
        await this.delay(650);
        break;
      }

      case 'RAID': {
        const target = this.getPlayer(action.targetId);
        this.emitFx('ACTION_CALLOUT', {
          actorId: actor.id,
          icon: '⚔️',
          title: 'RAID -7',
          detail: `${actor.name} raids ${target.name} (Unblockable)`,
          tone: 'raid'
        });
        this.setTurnAction(actor, `⚔️ RAID → ${target.name}`, 'raid');
        this.setBanner({
          icon: '⚔️',
          phase: 'UNBLOCKABLE',
          main: `${actor.name} → RAID → ${target.name}`,
          sub: 'Paid 7 coins — target must sacrifice 1 card',
          tone: 'raid'
        });
        this.state.targetMark = { playerId: target.id, label: 'RAID Target' };
        actor.coins -= 7;
        this.addLog(`${actor.name} launches a RAID (-7 coins) on ${target.name}!`, 'attack');
        this.syncAllSeats();
        this.emitFx('BUMP_COIN', { playerId: actor.id });
        this.emitFx('FLY_COIN', { fromId: actor.id, toId: 'center', count: 4 });
        await this.delay(1500);
        await this.terminateOneCard(target, `${target.name} RAIDED by ${actor.name}`, 'Unblockable Coup RAID (-7 coins)');
        break;
      }

      case 'FOREIGN_AID': {
        this.emitFx('ACTION_CALLOUT', {
          actorId: actor.id,
          icon: '📜',
          title: 'Foreign Aid +2',
          detail: `${actor.name} requests +2 coins (BARON can block)`,
          tone: 'aid'
        });
        this.setTurnAction(actor, '📜 Foreign Aid +2', 'aid');
        this.setBanner({
          icon: '📜',
          phase: 'BLOCK WINDOW',
          main: `${actor.name} → Foreign Aid (+2)`,
          sub: `Anyone claiming BARON can block ${actor.name}`,
          tone: 'aid'
        });
        this.addLog(`${actor.name} requests Foreign Aid (+2 coins).`, 'action');
        this.syncAllSeats();
        await this.delay(1400);

        const res = await this.runReactionWindow({
          actor,
          canBlockRoles: ['BARON'],
          anyoneCanBlock: true,
          promptBuilder: () => `${actor.name} requests Foreign Aid (+2). Block by claiming BARON, or Allow?`
        });

        let blocked = false;
        if (res.outcome === 'BLOCK') {
          blocked = await this.resolveBlockAttempt(res.blocker, 'BARON', 'Block Foreign Aid', actor);
        }

        if (!blocked && !checkVictory(this.state) && !actor.eliminated) {
          this.emitFx('FLY_COIN', { fromId: 'center', toId: actor.id, count: 2 });
          await this.delay(900);
          actor.coins += 2;
          this.addLog(`${actor.name} gained +2 coins from Foreign Aid.`, 'action');
          this.syncAllSeats();
          this.emitFx('BUMP_COIN', { playerId: actor.id });
          await this.delay(800);
        }
        break;
      }

      case 'TAX': {
        this.emitFx('ACTION_CALLOUT', {
          actorId: actor.id,
          icon: '🎩',
          title: 'Tax +3',
          detail: `${actor.name} claims BARON for +3 coins`,
          tone: 'tax'
        });
        this.setTurnAction(actor, '🎩 Tax +3 (BARON)', 'tax');
        this.setBanner({
          icon: '🎩',
          phase: 'CHALLENGE WINDOW',
          main: `${actor.name} → Tax (+3)`,
          sub: `Claims BARON • Challenge ${actor.name} or Pass?`,
          tone: 'tax'
        });
        this.addLog(`${actor.name} claims BARON for Tax (+3 coins).`, 'action');
        this.syncAllSeats();
        await this.delay(1400);

        const res = await this.runReactionWindow({
          actor,
          claimedRole: 'BARON',
          promptBuilder: () => `${actor.name} claims BARON for Tax (+3). Challenge or Pass?`
        });

        let proceeds = true;
        if (res.outcome === 'CHALLENGE') {
          proceeds = await this.runChallengeSpotlight(res.challenger, actor, 'BARON', 'Tax +3');
        }

        if (proceeds && !checkVictory(this.state) && !actor.eliminated) {
          this.emitFx('FLY_COIN', { fromId: 'center', toId: actor.id, count: 3 });
          await this.delay(940);
          actor.coins += 3;
          this.addLog(`${actor.name} collected +3 coins from Tax.`, 'action');
          this.syncAllSeats();
          this.emitFx('BUMP_COIN', { playerId: actor.id });
          await this.delay(800);
        }
        break;
      }

      case 'EXCHANGE': {
        this.emitFx('ACTION_CALLOUT', {
          actorId: actor.id,
          icon: '✨',
          title: 'Exchange',
          detail: `${actor.name} claims MAGICIAN to swap 2 cards`,
          tone: 'exchange'
        });
        this.setTurnAction(actor, '✨ Exchange (MAGICIAN)', 'exchange');
        this.setBanner({
          icon: '✨',
          phase: 'CHALLENGE WINDOW',
          main: `${actor.name} → Exchange`,
          sub: `Claims MAGICIAN • Challenge ${actor.name} or Pass?`,
          tone: 'exchange'
        });
        this.addLog(`${actor.name} claims MAGICIAN to Exchange cards.`, 'action');
        this.syncAllSeats();
        await this.delay(1400);

        const res = await this.runReactionWindow({
          actor,
          claimedRole: 'MAGICIAN',
          promptBuilder: () => `${actor.name} claims MAGICIAN to Exchange 2 cards. Challenge or Pass?`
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
        this.emitFx('ACTION_CALLOUT', {
          actorId: actor.id,
          icon: '🎭',
          title: 'Steal +2',
          detail: `${actor.name} steals from ${target.name} (Claims BANDITS)`,
          tone: 'steal'
        });
        this.setTurnAction(actor, `🎭 Steal → ${target.name}`, 'steal');
        this.setBanner({
          icon: '🎭',
          phase: 'STEP 1: CHALLENGE?',
          main: `${actor.name} → Steal (+2) → ${target.name}`,
          sub: `Claims BANDITS • Challenge ${actor.name} or Pass?`,
          tone: 'steal'
        });
        this.state.targetMark = { playerId: target.id, label: 'Steal Target' };
        this.addLog(`${actor.name} claims BANDITS to Steal from ${target.name}.`, 'attack');
        this.syncAllSeats();
        await this.delay(1400);

        const { proceeds, blocked } = await this.resolveTargetedAttackReaction({
          actor,
          target,
          claimedRole: 'BANDITS',
          challengeLabel: 'Steal +2',
          blockRoles: ['BANDITS', 'MAGICIAN'],
          blockContextText: 'Block Steal',
          challengePromptBuilder: (_, isTarget) =>
            isTarget
              ? `Step 1/2: ${actor.name} tries to Steal from YOU (claims BANDITS). Challenge first, or Pass (you can Block next)?`
              : `Step 1/2: ${actor.name} claims BANDITS to Steal from ${target.name}. Challenge ${actor.name} or Pass?`,
          blockPrompt: `Step 2/2: ${actor.name} is Stealing from YOU! Block with BANDITS / MAGICIAN, or Accept?`,
          blockBannerSub: `Waiting for ${target.name} to Block (BANDITS/MAGICIAN) or Accept`
        });

        if (proceeds && !blocked && !checkVictory(this.state) && !actor.eliminated && !target.eliminated) {
          const stolen = calculateStealAmount(target);
          if (stolen > 0) {
            this.emitFx('FLY_COIN', { fromId: target.id, toId: actor.id, count: stolen });
            await this.delay(920);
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
          await this.delay(800);
        }
        break;
      }

      case 'ASSASSINATE': {
        const target = this.getPlayer(action.targetId);
        actor.coins -= 3;
        this.emitFx('ACTION_CALLOUT', {
          actorId: actor.id,
          icon: '🗡️',
          title: 'Assassinate -3',
          detail: `${actor.name} assassinates ${target.name} (Paid 3 🪙 • SHADOW)`,
          tone: 'assassinate'
        });
        this.setTurnAction(actor, `🗡️ Kill → ${target.name}`, 'assassinate');
        this.setBanner({
          icon: '🗡️',
          phase: 'STEP 1: CHALLENGE?',
          main: `${actor.name} → Assassinate → ${target.name}`,
          sub: `Paid 3 🪙 • Claims SHADOW • Challenge ${actor.name} or Pass?`,
          tone: 'assassinate'
        });
        this.state.targetMark = { playerId: target.id, label: 'Assassinate!' };
        this.addLog(`${actor.name} pays 3 coins & claims SHADOW to Assassinate ${target.name}!`, 'attack');
        this.syncAllSeats();
        this.emitFx('BUMP_COIN', { playerId: actor.id });
        this.emitFx('FLY_COIN', { fromId: actor.id, toId: 'center', count: 3 });
        await this.delay(1400);

        const { proceeds, blocked } = await this.resolveTargetedAttackReaction({
          actor,
          target,
          claimedRole: 'SHADOW',
          challengeLabel: 'Assassinate -3',
          blockRoles: ['COUNTESS'],
          blockContextText: 'Block Assassinate',
          challengePromptBuilder: (_, isTarget) =>
            isTarget
              ? `Step 1/2: ${actor.name} Assassinates YOU (claims SHADOW). Challenge first, or Pass (you can Block next)?`
              : `Step 1/2: ${actor.name} claims SHADOW to Assassinate ${target.name}. Challenge ${actor.name} or Pass?`,
          blockPrompt: `Step 2/2: Assassination incoming from ${actor.name}! Block with COUNTESS or lose 1 card?`,
          blockBannerSub: `Waiting for ${target.name} to Block (COUNTESS) or Accept`
        });

        if (!proceeds) {
          if (!actor.eliminated) {
            actor.coins += 3;
            this.emitFx('FLY_COIN', { fromId: 'center', toId: actor.id, count: 3 });
            this.addLog(`3 coins refunded to ${actor.name} (Assassinate failed by challenge).`, 'info');
            this.syncAllSeats();
            this.emitFx('BUMP_COIN', { playerId: actor.id });
            await this.delay(850);
          }
          break;
        }

        if (blocked) {
          this.addLog(`${actor.name}'s 3 coins remain spent on the blocked Assassination.`, 'info');
          this.syncAllSeats();
          break;
        }

        if (!checkVictory(this.state) && !target.eliminated) {
          await this.terminateOneCard(target, `${target.name} ASSASSINATED by ${actor.name}`, 'Shadow Assassination succeeded');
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
      phase: 'MATCH OVER',
      main: `${winner ? winner.name : 'Player'} Wins!`,
      sub: 'Match complete',
      tone: 'income'
    });

    this.io.broadcast(SERVER_MSG.MATCH_OVER, {
      winnerId: this.state.winnerId,
      winnerName: winner ? winner.name : 'Unknown'
    });
    this.io.onMatchFinished();
  }
}
