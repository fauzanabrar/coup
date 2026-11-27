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
import { checkVictory, advanceTurn, calculateStealAmount, getEligibleTargets } from '../src/game/rules.js';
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

function createRoomPlayers(seatRoster, fillWithBots) {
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

  if (fillWithBots) {
    let botIdx = 0;
    for (let seatId = 1; seatId <= 4; seatId++) {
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
      players: createRoomPlayers(room.seats, room.fillWithBots),
      turnIndex: 0,
      turnNumber: 1,
      matchOver: false,
      winnerId: null,
      logs: [],
      statsBySeat: {},
      podBadges: {},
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
    this.syncAllSeats();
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
    this.setBanner({ icon: '🃏', main: 'Dealing Cards', sub: '2 hidden roles per player', tone: 'neutral' });
    this.addLog(`New ${this.state.players.length}-player online Coup match started.`, 'info');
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

      this.setBanner({ icon: '🪙', main: 'Starting Treasury', sub: '2 gold coins per player', tone: 'income' });
      for (const pid of dealOrder) {
        const p = this.getPlayer(pid);
        this.emitFx('FLY_COIN', { fromId: 'center', toId: pid, count: 2 });
        p.coins = 2;
        this.syncAllSeats();
        this.emitFx('BUMP_COIN', { playerId: pid });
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
    const responders = getLivingPlayers(this.state).filter(p => p.id !== actor.id);
    if (responders.length === 0) return { outcome: 'PASS' };

    const humanResponders = responders.filter(p => p.isHuman);
    const aiResponders = responders.filter(p => !p.isHuman);

    const aiPlans = aiResponders.map(ai => {
      const isTarget = target && target.id === ai.id;
      const canBlock = canBlockRoles.length > 0 && (anyoneCanBlock || isTarget);
      const isFatal = Boolean(isTarget && claimedRole === 'SHADOW');

      if (canBlock) {
        const blockRole = aiDecideBlock(ai, canBlockRoles, isFatal, this.state);
        if (blockRole) return { ai, decision: 'BLOCK', role: blockRole };
      }
      if (claimedRole) {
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
        await this.delay(1000 + Math.random() * 450);
        if (plan.decision === 'CHALLENGE') {
          this.emitFx('SFX', { sound: 'challenge' });
          this.setPodBadge(plan.ai.id, 'challenge', '👎 Challenge');
          await this.delay(950);
          return { outcome: 'CHALLENGE', challenger: plan.ai };
        }
        if (plan.decision === 'BLOCK') {
          return { outcome: 'BLOCK', blocker: plan.ai, blockRole: plan.role };
        }
        this.emitFx('SFX', { sound: 'pass' });
        this.setPodBadge(plan.ai.id, 'pass', '👍');
      }
      await this.delay(700);
      return { outcome: 'PASS' };
    }

    // Mixed / all-human reaction race: first Challenge or Block wins; otherwise wait until everyone passes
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

      const finish = result => {
        if (settled) return;
        settled = true;
        cleanup();
        resolve(result);
      };

      const maybeAllPassed = () => {
        if (passedSeats.size >= responders.length) {
          setTimeout(() => finish({ outcome: 'PASS' }), 650);
        }
      };

      // Schedule AI staggered reactions
      aiPlans.forEach((plan, index) => {
        const delayMs = 1100 + index * 900 + Math.random() * 350;
        const tid = setTimeout(() => {
          if (settled || this.cancelled) return;
          if (plan.decision === 'CHALLENGE') {
            this.emitFx('SFX', { sound: 'challenge' });
            this.setPodBadge(plan.ai.id, 'challenge', '👎 Challenge');
            setTimeout(() => finish({ outcome: 'CHALLENGE', challenger: plan.ai }), 900);
          } else if (plan.decision === 'BLOCK') {
            finish({ outcome: 'BLOCK', blocker: plan.ai, blockRole: plan.role });
          } else {
            this.emitFx('SFX', { sound: 'pass' });
            this.setPodBadge(plan.ai.id, 'pass', '👍');
            passedSeats.add(plan.ai.id);
            maybeAllPassed();
          }
        }, delayMs);
        timeoutIds.push(tid);
      });

      // Send reaction prompts to all living human responders
      humanResponders.forEach(human => {
        const isTarget = target && target.id === human.id;
        const canBlock = canBlockRoles.length > 0 && (anyoneCanBlock || isTarget);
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
              setTimeout(() => finish({ outcome: 'CHALLENGE', challenger: human }), 800);
            } else if (choice.decision === 'BLOCK') {
              finish({ outcome: 'BLOCK', blocker: human, blockRole: choice.role });
            } else {
              this.emitFx('SFX', { sound: 'pass' });
              this.setPodBadge(human.id, 'pass', '👍');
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
      main: `${challenger.name} challenges!`,
      sub: `Checking ${defender.name} for ${ROLES[claimedRole].name}`,
      tone: 'challenge'
    });
    this.addLog(
      `Seat ${challenger.id} (${challenger.name}) CHALLENGED Seat ${defender.id} (${defender.name}) for ${ROLES[claimedRole].name} (${contextLabel}).`,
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
        main: `${defender.name} proved ${ROLES[claimedRole].name}`,
        sub: 'Swapping proven card with deck...',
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
      this.addLog(`${victim.name} has been ELIMINATED!`, 'elim');
    }

    this.syncAllSeats();
    await this.delay(1400);
    this.setSpotlight({ active: false });
    await this.delay(1200);
  }

  async runExchangeFlow(actor) {
    this.setBanner({
      icon: '✨',
      main: `${actor.name} — Exchange`,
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
    const pool = [...aliveIndices.map(i => actor.cards[i].role), ...drawn];

    let keptRoles = [];
    let returnedRoles = [];

    if (actor.isHuman) {
      this.setBanner({
        icon: '✨',
        main: `${actor.name} — Exchange`,
        sub: 'Choosing cards to keep...',
        tone: 'exchange'
      });

      const keepIndices = await this.awaitSeatPrompt(
        actor.id,
        'EXCHANGE',
        SERVER_MSG.PROMPT_EXCHANGE,
        { pool, keepCount },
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
        main: `${actor.name} — Exchange`,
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
    await this.delay(900);
  }

  async resolveBlockAttempt(blocker, blockRole, blockContextText) {
    this.emitFx('SFX', { sound: 'block' });
    this.state.podBadges = {};
    this.setPodBadge(blocker.id, 'block', `🛡️ ${ROLES[blockRole].name}`);
    this.setBanner({
      icon: '🛡️',
      main: `${blocker.name} Blocks!`,
      sub: `Claims ${ROLES[blockRole].name} (${blockContextText})`,
      tone: 'block'
    });
    this.addLog(`${blocker.name} claims ${ROLES[blockRole].name} to ${blockContextText}!`, 'block');

    await this.delay(1800);

    const res = await this.runReactionWindow({
      actor: blocker,
      claimedRole: blockRole,
      canBlockRoles: [],
      promptBuilder: () => `Believe Seat ${blocker.id} holds ${ROLES[blockRole].name} to block?`
    });

    if (res.outcome === 'CHALLENGE') {
      return await this.runChallengeSpotlight(res.challenger, blocker, blockRole, blockContextText);
    }

    this.addLog(`Block by ${blocker.name} accepted.`, 'block');
    this.syncAllSeats();
    await this.delay(800);
    return true;
  }

  async resolveTargetedAttackReaction({
    actor,
    target,
    claimedRole,
    challengeLabel,
    blockRoles,
    blockContextText,
    promptBuilder,
    postChallengePrompt,
    isFatalAttack
  }) {
    const res = await this.runReactionWindow({
      actor,
      target,
      claimedRole,
      canBlockRoles: blockRoles,
      anyoneCanBlock: false,
      promptBuilder
    });

    let proceeds = true;
    let blocked = false;

    if (res.outcome === 'CHALLENGE') {
      proceeds = await this.runChallengeSpotlight(res.challenger, actor, claimedRole, challengeLabel);
      if (proceeds && !checkVictory(this.state) && !target.eliminated) {
        if (target.isHuman) {
          const postBlock = await this.awaitSeatPrompt(
            target.id,
            'REACTION',
            SERVER_MSG.PROMPT_REACTION,
            { promptText: postChallengePrompt, canChallenge: false, canBlock: true, blockRoles },
            17000,
            () => ({ decision: 'PASS' }),
            msg => {
              if (msg.type !== 'REACTION') return null;
              if (msg.decision === 'PASS') return { decision: 'PASS' };
              if (msg.decision === 'BLOCK' && blockRoles.includes(msg.role)) {
                return { decision: 'BLOCK', role: msg.role };
              }
              return null;
            }
          );
          if (postBlock.decision === 'BLOCK') {
            blocked = await this.resolveBlockAttempt(target, postBlock.role, blockContextText);
          }
        } else {
          const aiBlockRole = aiDecideBlock(target, blockRoles, isFatalAttack, this.state);
          if (aiBlockRole) {
            blocked = await this.resolveBlockAttempt(target, aiBlockRole, blockContextText);
          }
        }
      }
    } else if (res.outcome === 'BLOCK') {
      blocked = await this.resolveBlockAttempt(res.blocker, res.blockRole, blockContextText);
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
      main: `${actor.name}'s Turn`,
      sub: actor.isHuman ? 'Waiting for player move...' : 'Thinking of a move...',
      tone: 'neutral'
    });

    const action = await this.promptTurnAction(actor);

    switch (action.type) {
      case 'INCOME': {
        this.setBanner({ icon: '🪙', main: 'Income +1', sub: `${actor.name} takes 1 coin`, tone: 'income' });
        this.addLog(`${actor.name} takes Income (+1 coin).`, 'action');
        this.syncAllSeats();
        await this.delay(500);
        this.emitFx('FLY_COIN', { fromId: 'center', toId: actor.id, count: 1 });
        await this.delay(900);
        actor.coins += 1;
        this.syncAllSeats();
        this.emitFx('BUMP_COIN', { playerId: actor.id });
        await this.delay(950);
        break;
      }

      case 'RAID': {
        const target = this.getPlayer(action.targetId);
        this.setBanner({
          icon: '⚔️',
          main: 'Raid -7',
          sub: `${actor.name} → ${target.name} (unblockable)`,
          tone: 'raid'
        });
        this.state.targetMark = { playerId: target.id, label: 'RAID Target' };
        actor.coins -= 7;
        this.addLog(`${actor.name} launches a RAID (-7 coins) on ${target.name}!`, 'attack');
        this.syncAllSeats();
        this.emitFx('BUMP_COIN', { playerId: actor.id });
        this.emitFx('FLY_COIN', { fromId: actor.id, toId: 'center', count: 4 });
        await this.delay(1800);
        await this.terminateOneCard(target, `${target.name} RAIDED by ${actor.name}`, 'Unblockable Coup RAID');
        break;
      }

      case 'FOREIGN_AID': {
        this.setBanner({
          icon: '📜',
          main: 'Foreign Aid +2',
          sub: `${actor.name} • Blocked by BARON`,
          tone: 'aid'
        });
        this.addLog(`${actor.name} requests Foreign Aid (+2 coins).`, 'action');
        this.syncAllSeats();
        await this.delay(1800);

        const res = await this.runReactionWindow({
          actor,
          canBlockRoles: ['BARON'],
          anyoneCanBlock: true,
          promptBuilder: () => 'BARON can block Foreign Aid (+2)'
        });

        let blocked = false;
        if (res.outcome === 'BLOCK') {
          blocked = await this.resolveBlockAttempt(res.blocker, 'BARON', 'Block Foreign Aid');
        }

        if (!blocked && !checkVictory(this.state) && !actor.eliminated) {
          this.emitFx('FLY_COIN', { fromId: 'center', toId: actor.id, count: 2 });
          await this.delay(920);
          actor.coins += 2;
          this.addLog(`${actor.name} gained +2 coins from Foreign Aid.`, 'action');
          this.syncAllSeats();
          this.emitFx('BUMP_COIN', { playerId: actor.id });
          await this.delay(850);
        }
        break;
      }

      case 'TAX': {
        this.setBanner({ icon: '🎩', main: 'Tax +3', sub: `${actor.name} claims BARON`, tone: 'tax' });
        this.addLog(`${actor.name} claims BARON for Tax (+3 coins).`, 'action');
        this.syncAllSeats();
        await this.delay(1800);

        const res = await this.runReactionWindow({
          actor,
          claimedRole: 'BARON',
          promptBuilder: () => `Believe Seat ${actor.id} holds BARON for Tax +3?`
        });

        let proceeds = true;
        if (res.outcome === 'CHALLENGE') {
          proceeds = await this.runChallengeSpotlight(res.challenger, actor, 'BARON', 'Tax +3');
        }

        if (proceeds && !checkVictory(this.state) && !actor.eliminated) {
          this.emitFx('FLY_COIN', { fromId: 'center', toId: actor.id, count: 3 });
          await this.delay(960);
          actor.coins += 3;
          this.addLog(`${actor.name} collected +3 coins from Tax.`, 'action');
          this.syncAllSeats();
          this.emitFx('BUMP_COIN', { playerId: actor.id });
          await this.delay(850);
        }
        break;
      }

      case 'EXCHANGE': {
        this.setBanner({ icon: '✨', main: 'Exchange', sub: `${actor.name} claims MAGICIAN`, tone: 'exchange' });
        this.addLog(`${actor.name} claims MAGICIAN to Exchange cards.`, 'action');
        this.syncAllSeats();
        await this.delay(1800);

        const res = await this.runReactionWindow({
          actor,
          claimedRole: 'MAGICIAN',
          promptBuilder: () => `Believe Seat ${actor.id} holds MAGICIAN?`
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
        this.setBanner({
          icon: '🎭',
          main: 'Steal +2',
          sub: `${actor.name} → ${target.name} (BANDITS)`,
          tone: 'steal'
        });
        this.state.targetMark = { playerId: target.id, label: 'Steal Target' };
        this.addLog(`${actor.name} claims BANDITS to Steal from ${target.name}.`, 'attack');
        this.syncAllSeats();
        await this.delay(1800);

        const { proceeds, blocked } = await this.resolveTargetedAttackReaction({
          actor,
          target,
          claimedRole: 'BANDITS',
          challengeLabel: 'Steal +2',
          blockRoles: ['BANDITS', 'MAGICIAN'],
          blockContextText: 'Block Steal',
          promptBuilder: (_, isTarget) =>
            isTarget
              ? `Seat ${actor.id} is Stealing from you! Block or Challenge?`
              : `Believe Seat ${actor.id} holds BANDITS to Steal?`,
          postChallengePrompt: 'Steal still active! Block with BANDITS or MAGICIAN?',
          isFatalAttack: false
        });

        if (proceeds && !blocked && !checkVictory(this.state) && !actor.eliminated && !target.eliminated) {
          const stolen = calculateStealAmount(target);
          if (stolen > 0) {
            this.emitFx('FLY_COIN', { fromId: target.id, toId: actor.id, count: stolen });
            await this.delay(940);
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
          await this.delay(850);
        }
        break;
      }

      case 'ASSASSINATE': {
        const target = this.getPlayer(action.targetId);
        actor.coins -= 3;
        this.setBanner({
          icon: '🗡️',
          main: 'Assassinate -3',
          sub: `${actor.name} → ${target.name} (SHADOW)`,
          tone: 'assassinate'
        });
        this.state.targetMark = { playerId: target.id, label: 'Assassinate!' };
        this.addLog(`${actor.name} pays 3 coins & claims SHADOW to Assassinate ${target.name}!`, 'attack');
        this.syncAllSeats();
        this.emitFx('BUMP_COIN', { playerId: actor.id });
        this.emitFx('FLY_COIN', { fromId: actor.id, toId: 'center', count: 3 });
        await this.delay(1800);

        const { proceeds, blocked } = await this.resolveTargetedAttackReaction({
          actor,
          target,
          claimedRole: 'SHADOW',
          challengeLabel: 'Assassinate -3',
          blockRoles: ['COUNTESS'],
          blockContextText: 'Block Assassinate',
          promptBuilder: (_, isTarget) =>
            isTarget
              ? `Seat ${actor.id} is Assassinating you! Block with COUNTESS?`
              : `Believe Seat ${actor.id} holds SHADOW to Assassinate?`,
          postChallengePrompt: 'Assassination incoming! Block with COUNTESS?',
          isFatalAttack: true
        });

        if (proceeds && !blocked && !checkVictory(this.state) && !target.eliminated) {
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
