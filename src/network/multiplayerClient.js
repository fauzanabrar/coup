/**
 * Client-side WebSocket controller for Online Multiplayer Coup.
 * Listens to authoritative server events and drives UI renderers/prompts without running a competing turn loop.
 */

import { ROLES } from '../config/roles.js';
import { settings } from '../config/settings.js';
import { CLIENT_MSG, SERVER_MSG } from './protocol.js';
import { state, uiFlow, getPlayer, escapeHTML } from '../state/gameState.js';
import { sfx } from '../audio/soundEngine.js';
import { setActionBanner } from '../ui/banner.js';
import { renderRoleCardHTML, renderRoleCardBackHTML } from '../ui/cardTemplates.js';
import {
  animateFlyingCoins,
  animateFlyingCard,
  animateActionCallout,
  triggerDeckShuffleAnim,
  triggerArenaShake,
  showTurnArrow,
  clearTurnArrow,
  startTimerRing,
  stopTimer
} from '../ui/animations.js';
import {
  renderAllSeats,
  bumpCoinCounter,
  showEmoteOnPlayer,
  showQuickChatOnPlayer
} from '../ui/seatRenderer.js';
import {
  renderBottomTrayWaiting,
  renderHumanActionBar,
  closeTargetSelection,
  promptHumanReaction
} from '../ui/actionDock.js';
import { openMatchSummaryModal, renderLogList } from '../ui/modals.js';

const STORAGE_KEY = 'coup_multiplayer_session';

class MultiplayerClient {
  constructor() {
    this.ws = null;
    this.connected = false;
    this.heartbeatId = null;
    this.mySeatId = 1;
    this.roomCode = null;
    this.playerToken = null;
    this.lobby = null;
    this.errorMsg = '';
    this.showingBoardLobby = false;
    this.quickPlayTargetAt = 0;
    this.quickPlayTotalMs = 10000;
    this.onLobbyChange = null;
    this.onBoardLobbyRender = null;
    this.onMainMenuRefresh = null;
    this.onSwitchToSolo = null;
  }

  getSession() {
    try {
      const raw = sessionStorage.getItem(STORAGE_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  }

  saveSession(roomCode, playerToken) {
    try {
      sessionStorage.setItem(STORAGE_KEY, JSON.stringify({ roomCode, playerToken }));
    } catch (_) {}
  }

  clearSession() {
    try {
      sessionStorage.removeItem(STORAGE_KEY);
    } catch (_) {}
  }

  connect() {
    if (this.ws && (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)) {
      return Promise.resolve();
    }

    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const wsUrl = `${proto}//${window.location.host}/ws`;

    return new Promise((resolve, reject) => {
      const ws = new WebSocket(wsUrl);
      this.ws = ws;

      ws.onopen = () => {
        this.connected = true;
        this.errorMsg = '';
        this.startHeartbeat();
        this.notifyLobby();
        resolve();
      };

      ws.onmessage = event => {
        try {
          const msg = JSON.parse(event.data);
          this.handleServerMessage(msg);
        } catch (err) {
          console.error('Bad WS payload:', err);
        }
      };

      ws.onerror = () => {
        this.errorMsg = 'Unable to connect to multiplayer server.';
        this.notifyLobby();
        reject(new Error('WS_CONNECT_ERROR'));
      };

      ws.onclose = () => {
        this.connected = false;
        this.stopHeartbeat();
        this.notifyLobby();
      };
    });
  }

  startHeartbeat() {
    this.stopHeartbeat();
    this.heartbeatId = setInterval(() => {
      if (this.ws && this.ws.readyState === WebSocket.OPEN) {
        this.send(CLIENT_MSG.PING);
      }
    }, 25000);
  }

  stopHeartbeat() {
    if (this.heartbeatId) {
      clearInterval(this.heartbeatId);
      this.heartbeatId = null;
    }
  }

  send(type, payload = {}) {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return false;
    this.ws.send(JSON.stringify({ type, ...payload }));
    return true;
  }

  async createRoom(playerName) {
    this.errorMsg = '';
    await this.connect();
    this.send(CLIENT_MSG.CREATE_ROOM, { playerName });
  }

  async quickPlay(playerName) {
    this.errorMsg = '';
    await this.connect();
    this.send(CLIENT_MSG.QUICK_PLAY, { playerName });
  }

  syncQuickPlayClock(lobby) {
    if (lobby?.quickPlayActive) {
      const remaining = Number(lobby.quickPlayRemainingMs) || 0;
      this.quickPlayTotalMs = Number(lobby.quickPlayTotalMs) || 10000;
      this.quickPlayTargetAt = Date.now() + remaining;
    } else {
      this.quickPlayTargetAt = 0;
    }
  }

  async joinRoom(roomCode, playerName) {
    this.errorMsg = '';
    await this.connect();
    const saved = this.getSession();
    const token = saved && saved.roomCode === roomCode.toUpperCase() ? saved.playerToken : null;
    this.send(CLIENT_MSG.JOIN_ROOM, { roomCode, playerName, playerToken: token });
  }

  async reconnectSavedSession() {
    const saved = this.getSession();
    if (!saved?.roomCode || !saved?.playerToken) return;
    await this.connect();
    this.send(CLIENT_MSG.RECONNECT, { roomCode: saved.roomCode, playerToken: saved.playerToken });
  }

  setFillWithBots(fillWithBots) {
    this.send(CLIENT_MSG.SET_ROOM_OPTIONS, { fillWithBots });
  }

  addBot(personality = null, seatId = null) {
    this.send(CLIENT_MSG.ADD_BOT, { personality, seatId });
  }

  removeBot(seatId = null) {
    this.send(CLIENT_MSG.REMOVE_BOT, { seatId });
  }

  kickPlayer(seatId) {
    this.send(CLIENT_MSG.KICK_PLAYER, { seatId });
  }

  startMatch() {
    this.send(CLIENT_MSG.START_MATCH);
  }

  leaveRoom(silentSwitch = false) {
    this.send(CLIENT_MSG.LEAVE_ROOM);
    this.roomCode = null;
    this.playerToken = null;
    this.lobby = null;
    this.showingBoardLobby = false;
    this.quickPlayTargetAt = 0;
    this.clearSession();
    state.mode = 'solo';
    state.roomCode = null;
    state.players = [];
    state.matchId += 1;
    stopTimer();
    clearTurnArrow();
    closeTargetSelection();
    const centerHub = document.getElementById('center-hub');
    if (centerHub) centerHub.style.display = '';
    document.getElementById('lobby-center-card')?.classList.add('hidden');
    this.notifyLobby();
    if (!silentSwitch && this.onSwitchToSolo) this.onSwitchToSolo();
  }

  notifyLobby() {
    if (this.onLobbyChange) this.onLobbyChange();
    if (this.showingBoardLobby && this.onBoardLobbyRender) this.onBoardLobbyRender();
    if (this.onMainMenuRefresh && document.getElementById('main-menu-overlay')?.classList.contains('active')) {
      this.onMainMenuRefresh();
    }
  }

  openBoardLobby() {
    if (!this.roomCode || !this.lobby) return false;
    this.showingBoardLobby = true;
    this.errorMsg = '';

    state.mode = 'online';
    state.roomCode = this.roomCode;
    state.mySeatId = this.mySeatId;
    state.players = [];
    state.matchOver = false;
    state.winnerId = null;
    state.podBadges = {};
    state.turnAction = null;
    state.calloutHiddenActorId = null;
    state.targetMark = null;
    state.deckCount = 15;
    state.turnNumber = 1;
    state.logs = [];
    uiFlow.pendingHumanResolver = null;

    stopTimer();
    clearTurnArrow();
    closeTargetSelection();
    const arrowLayer = document.getElementById('turn-arrow-layer');
    if (arrowLayer) arrowLayer.innerHTML = '';
    const fxLayer = document.getElementById('fx-layer');
    if (fxLayer) fxLayer.innerHTML = '';

    document.getElementById('spotlight-overlay')?.classList.remove('active');
    document.getElementById('summary-overlay')?.classList.remove('active');
    document.getElementById('lobby-overlay')?.classList.remove('active');
    document.getElementById('main-menu-overlay')?.classList.remove('active');

    uiFlow.onSendEmote = emote => this.send(CLIENT_MSG.SEND_EMOTE, { emote });
    uiFlow.onSendChat = msg => this.send(CLIENT_MSG.SEND_CHAT, { msg });

    if (this.onBoardLobbyRender) this.onBoardLobbyRender();
    return true;
  }

  enterOnlineMode(roomCode, mySeatId, remoteMatchId = null) {
    // Bump matchId to cleanly cancel any running local Solo match loop
    this.showingBoardLobby = false;
    this.quickPlayTargetAt = 0;
    state.matchId = remoteMatchId ?? (state.matchId + 1);
    state.mode = 'online';
    state.roomCode = roomCode;
    state.mySeatId = mySeatId;
    uiFlow.pendingHumanResolver = null;
    stopTimer();
    clearTurnArrow();
    closeTargetSelection();
    document.getElementById('spotlight-overlay').classList.remove('active');
    document.getElementById('summary-overlay').classList.remove('active');
    document.getElementById('lobby-overlay').classList.remove('active');
    document.getElementById('main-menu-overlay')?.classList.remove('active');
    const centerHub = document.getElementById('center-hub');
    if (centerHub) centerHub.style.display = '';
    const centerCard = document.getElementById('lobby-center-card');
    if (centerCard) {
      centerCard.classList.add('hidden');
      centerCard.innerHTML = '';
    }
    renderBottomTrayWaiting('Preparing table...');

    uiFlow.onSendEmote = emote => this.send(CLIENT_MSG.SEND_EMOTE, { emote });
    uiFlow.onSendChat = msg => this.send(CLIENT_MSG.SEND_CHAT, { msg });
  }

  handleServerMessage(msg) {
    switch (msg.type) {
      case SERVER_MSG.PONG:
        break;

      case SERVER_MSG.ERROR:
        this.errorMsg = msg.message || 'Server error';
        this.notifyLobby();
        break;

      case SERVER_MSG.ROOM_JOINED:
        this.roomCode = msg.roomCode;
        this.mySeatId = msg.mySeatId;
        this.playerToken = msg.playerToken;
        this.lobby = msg.lobby;
        this.syncQuickPlayClock(msg.lobby);
        this.errorMsg = '';
        this.saveSession(msg.roomCode, msg.playerToken);
        if (!msg.lobby?.inMatch) {
          this.openBoardLobby();
        } else {
          this.showingBoardLobby = false;
          document.getElementById('lobby-overlay')?.classList.remove('active');
          document.getElementById('main-menu-overlay')?.classList.remove('active');
        }
        this.notifyLobby();
        break;

      case SERVER_MSG.LOBBY_UPDATE:
        this.lobby = msg;
        this.syncQuickPlayClock(msg);
        if (this.lobby?.players) {
          const me = this.lobby.players.find(p => p.seatId === this.mySeatId);
          if (me) settings.playerName = me.name;
        }
        if (msg.inMatch && this.showingBoardLobby) {
          this.enterOnlineMode(this.roomCode, this.mySeatId);
        }
        this.notifyLobby();
        break;

      case SERVER_MSG.ROOM_CLOSED:
        if (msg.reason === 'Left room.' && !this.roomCode) {
          break;
        }
        this.roomCode = null;
        this.playerToken = null;
        this.lobby = null;
        this.showingBoardLobby = false;
        this.quickPlayTargetAt = 0;
        this.clearSession();
        if (msg.reason && msg.reason !== 'Left room.') {
          this.errorMsg = msg.reason;
        }
        state.mode = 'solo';
        state.roomCode = null;
        state.players = [];
        stopTimer();
        clearTurnArrow();
        closeTargetSelection();
        const ch = document.getElementById('center-hub');
        if (ch) ch.style.display = '';
        document.getElementById('lobby-center-card')?.classList.add('hidden');
        this.notifyLobby();
        if (uiFlow.onOpenMenu && msg.reason && msg.reason !== 'Left room.') {
          document.getElementById('lobby-overlay').classList.remove('active');
          uiFlow.onOpenMenu();
        }
        break;

      case SERVER_MSG.STATE_SYNC: {
        const s = msg.state;
        const isNewMatch =
          this.showingBoardLobby ||
          state.mode !== 'online' ||
          state.roomCode !== this.roomCode ||
          state.matchId !== s.matchId;
        if (isNewMatch) {
          this.enterOnlineMode(this.roomCode, msg.mySeatId || this.mySeatId, s.matchId);
        }
        state.mySeatId = msg.mySeatId || this.mySeatId;
        state.matchId = s.matchId;
        state.deckCount = s.deckCount;
        state.players = s.players;
        state.turnIndex = s.turnIndex;
        state.turnNumber = s.turnNumber;
        state.matchOver = s.matchOver;
        state.winnerId = s.winnerId;
        state.logs = s.logs || [];
        state.stats = s.stats || { humanChallengesWon: 0, humanChallengesLost: 0 };
        state.podBadges = s.podBadges || {};
        state.turnAction = s.turnAction || null;
        state.targetMark = s.targetMark || null;
        renderAllSeats(s.matchOver);
        renderLogList();
        if (!uiFlow.pendingHumanResolver && !s.matchOver) {
          const activePlayer = state.players[state.turnIndex];
          const localPlayer = getPlayer(state.mySeatId);
          const stillDealing = s.players.some(p => (p.cards?.length || 0) < 2);
          const stillSettingUp =
            s.turnNumber === 1 &&
            !state.turnAction &&
            localPlayer &&
            !localPlayer.eliminated &&
            localPlayer.cards.some(c => c.alive && !c.revealed);

          if (stillDealing) {
            renderBottomTrayWaiting('Dealing cards...');
          } else if (stillSettingUp) {
            renderBottomTrayWaiting('Preparing table...');
          } else if (activePlayer) {
            if (state.turnAction) {
              renderBottomTrayWaiting(`${activePlayer.name}: ${state.turnAction.text}`);
            } else if (activePlayer.id !== state.mySeatId) {
              renderBottomTrayWaiting(`${activePlayer.name} choosing...`);
            } else {
              renderBottomTrayWaiting('Your turn...');
            }
          }
        }
        break;
      }

      case SERVER_MSG.BANNER_UPDATE:
        setActionBanner(msg);
        break;

      case SERVER_MSG.FX_EVENT:
        this.handleFxEvent(msg);
        break;

      case SERVER_MSG.SPOTLIGHT_STATE:
        this.renderRemoteSpotlight(msg);
        break;

      case SERVER_MSG.PROMPT_TURN_ACTION:
        this.handlePromptTurnAction(msg);
        break;

      case SERVER_MSG.PROMPT_REACTION:
        this.handlePromptReaction(msg);
        break;

      case SERVER_MSG.PROMPT_SACRIFICE:
        this.handlePromptSacrifice(msg);
        break;

      case SERVER_MSG.PROMPT_EXCHANGE:
        this.handlePromptExchange(msg);
        break;

      case SERVER_MSG.CLEAR_PROMPT:
        stopTimer();
        closeTargetSelection();
        uiFlow.pendingHumanResolver = null;
        if (!state.matchOver) {
          renderBottomTrayWaiting('Resolving...');
        }
        break;

      case SERVER_MSG.MATCH_OVER:
        this.handleMatchOver(msg);
        break;
    }
  }

  handleFxEvent(msg) {
    switch (msg.fx) {
      case 'FLY_COIN':
        animateFlyingCoins(msg.fromId, msg.toId, msg.count);
        break;
      case 'FLY_CARD':
        animateFlyingCard(msg.fromId, msg.toId);
        break;
      case 'ACTION_CALLOUT':
        animateActionCallout(msg);
        break;
      case 'SHUFFLE_DECK':
        triggerDeckShuffleAnim();
        break;
      case 'SHAKE_ARENA':
        triggerArenaShake();
        break;
      case 'TURN_ARROW':
        showTurnArrow(msg.toPlayerId);
        break;
      case 'BUMP_COIN':
        bumpCoinCounter(msg.playerId);
        break;
      case 'TIMER_RING':
        startTimerRing(msg.playerId, msg.durationMs || 0);
        break;
      case 'STOP_TIMER':
        stopTimer();
        break;
      case 'SFX':
        sfx.play(msg.sound);
        break;
      case 'EMOTE':
        showEmoteOnPlayer(msg.playerId, msg.emote);
        break;
      case 'CHAT':
        showQuickChatOnPlayer(msg.playerId, msg.msg);
        break;
    }
  }

  renderRemoteSpotlight(msg) {
    const overlay = document.getElementById('spotlight-overlay');
    const content = document.getElementById('spotlight-content');

    if (!msg.active) {
      overlay.classList.remove('active');
      return;
    }

    overlay.classList.add('active');

    if (msg.mode === 'CHALLENGE') {
      content.innerHTML = `
        <div class="mb-2">
          <div class="font-display text-base font-bold text-amber-300 drop-shadow">
            ${escapeHTML(msg.challengerName)} CHALLENGED ${escapeHTML(msg.defenderName)}
          </div>
          <div class="text-xs font-extrabold text-slate-200 mt-0.5">
            ${escapeHTML(msg.contextLabel)} • Claimed ${ROLES[msg.claimedRole].name}
          </div>
        </div>
        <div class="flex items-center justify-center gap-4 my-3">
          ${msg.cardsMeta.map((c, idx) => {
            if (!c.alive && c.role) return renderRoleCardHTML({ role: c.role, alive: false }, 'card-lg');
            if (idx === msg.revealIdx && msg.revealedRole) {
              return `
                <div class="relative">
                  ${renderRoleCardHTML({ role: msg.revealedRole, alive: true }, 'card-lg')}
                  ${msg.showWinStamp ? `<div class="win-stamp"><div class="win-stamp-text">WIN</div></div>` : ''}
                </div>`;
            }
            return renderRoleCardBackHTML('card-lg');
          }).join('')}
        </div>
      `;
      return;
    }

    if (msg.mode === 'TERMINATE_WAIT') {
      content.innerHTML = `
        <div class="mb-2">
          <div class="font-display text-base font-bold text-amber-200 drop-shadow">${escapeHTML(msg.headline)}</div>
          ${msg.subline ? `<div class="text-xs font-extrabold text-slate-300 mt-0.5">${escapeHTML(msg.subline)}</div>` : ''}
          <div class="text-[11px] font-bold text-rose-300 mt-1">${escapeHTML(msg.victimName)} choosing...</div>
        </div>
        <div class="flex items-center justify-center gap-4 my-3">
          ${msg.cardsMeta.map(c => {
            if (!c.alive && c.role) return renderRoleCardHTML({ role: c.role, alive: false }, 'card-lg');
            return renderRoleCardBackHTML('card-lg');
          }).join('')}
        </div>
      `;
      return;
    }

    if (msg.mode === 'TERMINATE_SLAM') {
      content.innerHTML = `
        <div class="mb-2">
          <div class="font-display text-base font-bold text-rose-300 drop-shadow">${escapeHTML(msg.headline)}</div>
          <div class="text-xs font-extrabold text-slate-200 mt-0.5">${escapeHTML(msg.victimName)} lost ${ROLES[msg.lostRole].name}!</div>
        </div>
        <div class="flex items-center justify-center gap-4 my-3">
          ${msg.cardsMeta.map((c, idx) => {
            if (idx === msg.chosenIdx && c.role) return renderRoleCardHTML({ role: c.role, alive: false }, 'card-lg', '', true);
            if (!c.alive && c.role) return renderRoleCardHTML({ role: c.role, alive: false }, 'card-lg');
            return renderRoleCardBackHTML('card-lg');
          }).join('')}
        </div>
      `;
    }
  }

  handlePromptTurnAction(msg) {
    renderHumanActionBar();
    uiFlow.pendingHumanResolver = action => {
      stopTimer();
      uiFlow.pendingHumanResolver = null;
      this.send(CLIENT_MSG.TURN_ACTION, { actionType: action.type, targetId: action.targetId });
      renderBottomTrayWaiting('Sending...');
    };
    startTimerRing(
      state.mySeatId,
      Math.max(2000, (msg.deadlineMs || 22000) - 1000),
      () => {
        closeTargetSelection();
        uiFlow.pendingHumanResolver = null;
        renderBottomTrayWaiting('Time up...');
      },
      null,
      true
    );
  }

  handlePromptReaction(msg) {
    promptHumanReaction({
      promptText: msg.promptText,
      canChallenge: msg.canChallenge,
      canBlock: msg.canBlock,
      blockRoles: msg.blockRoles || [],
      durationMs: Math.max(2000, (msg.deadlineMs || 17000) - 1000),
      forceTimer: true
    })
      .then(choice => {
        this.send(CLIENT_MSG.REACTION, { decision: choice.decision, role: choice.role });
        renderBottomTrayWaiting('Sent...');
      })
      .catch(() => {});
  }

  handlePromptSacrifice(msg) {
    const overlay = document.getElementById('spotlight-overlay');
    const content = document.getElementById('spotlight-content');
    overlay.classList.add('active');

    let selected = null;
    const renderPicker = () => {
      content.innerHTML = `
        <div class="mb-2">
          <div class="font-display text-base font-bold text-rose-300 drop-shadow">${escapeHTML(msg.headline)}</div>
          ${msg.subline ? `<div class="text-[11px] font-bold text-slate-300 mt-0.5">${escapeHTML(msg.subline)}</div>` : ''}
          <div class="text-xs font-extrabold text-amber-200 mt-1">Choose 1 card to lose</div>
          <div class="reaction-timer-track mt-2 max-w-[240px] mx-auto">
            <div class="reaction-timer-fill" id="spotlight-timer-fill"></div>
          </div>
        </div>
        <div class="flex items-start justify-center gap-4 my-3">
          ${msg.cards.map((card, idx) => {
            const selClass = selected === idx ? 'selectable-card' : '';
            const attrs = card.alive ? `data-remote-sac-idx="${idx}"` : '';
            const role = ROLES[card.role];
            return `
              <div class="flex flex-col items-center gap-1.5">
                ${renderRoleCardHTML(card, `card-lg ${selClass}`, attrs)}
                <span class="text-[10px] font-bold ${card.alive ? 'text-slate-300' : 'text-slate-500'} max-w-[104px] leading-tight">
                  ${card.alive ? escapeHTML(role.shortEffect) : 'Lost'}
                </span>
              </div>`;
          }).join('')}
        </div>
        <button id="btn-remote-sac-confirm" class="react-btn react-pass w-44 ${selected === null ? 'opacity-50' : ''}" ${selected === null ? 'disabled' : ''}>
          Confirm
        </button>
      `;

      content.querySelectorAll('[data-remote-sac-idx]').forEach(el => {
        el.onclick = () => {
          sfx.play('click');
          selected = Number(el.getAttribute('data-remote-sac-idx'));
          renderPicker();
        };
      });

      document.getElementById('btn-remote-sac-confirm').onclick = () => {
        if (selected === null) return;
        sfx.play('click');
        stopTimer();
        this.send(CLIENT_MSG.SACRIFICE_CHOICE, { cardIndex: selected });
      };
    };

    renderPicker();
    startTimerRing(
      state.mySeatId,
      Math.max(2000, (msg.deadlineMs || 25000) - 1000),
      null,
      () => document.getElementById('spotlight-timer-fill'),
      true
    );
  }

  handlePromptExchange(msg) {
    const overlay = document.getElementById('spotlight-overlay');
    const content = document.getElementById('spotlight-content');
    overlay.classList.add('active');

    const selectedSet = new Set();
    const handCount = typeof msg.handCount === 'number' ? msg.handCount : Math.max(0, msg.pool.length - 2);
    const renderPicker = () => {
      const done = selectedSet.size === msg.keepCount;
      content.innerHTML = `
        <div class="mb-2">
          <div class="font-display text-base font-bold text-purple-300 drop-shadow">Magician Exchange</div>
          <div class="text-xs font-extrabold text-amber-200 mt-0.5">
            Keep ${msg.keepCount} card${msg.keepCount > 1 ? 's' : ''} (${selectedSet.size}/${msg.keepCount})
          </div>
          <div class="reaction-timer-track mt-2 max-w-[240px] mx-auto">
            <div class="reaction-timer-fill" id="spotlight-timer-fill"></div>
          </div>
        </div>
        <div class="flex flex-wrap items-start justify-center gap-3 my-3">
          ${msg.pool.map((roleId, idx) => {
            const isSel = selectedSet.has(idx);
            const fromHand = idx < handCount;
            const role = ROLES[roleId];
            return `
              <div class="flex flex-col items-center gap-1">
                <span class="text-[9px] font-extrabold px-1.5 py-0.5 rounded-full ${fromHand ? 'bg-slate-700 text-slate-200' : 'bg-purple-500/30 border border-purple-400/60 text-purple-200'}">
                  ${fromHand ? 'Hand' : 'Drawn'}
                </span>
                ${renderRoleCardHTML({ role: roleId, alive: true }, isSel ? 'selectable-card' : '', `data-remote-ex-idx="${idx}"`)}
                <span class="text-[9px] font-bold text-slate-300 max-w-[68px] leading-tight">${escapeHTML(role.shortEffect)}</span>
              </div>`;
          }).join('')}
        </div>
        <button id="btn-remote-ex-confirm" class="react-btn react-pass w-48 ${!done ? 'opacity-50' : ''}" ${!done ? 'disabled' : ''}>
          Confirm
        </button>
      `;

      content.querySelectorAll('[data-remote-ex-idx]').forEach(el => {
        el.onclick = () => {
          sfx.play('click');
          const idx = Number(el.getAttribute('data-remote-ex-idx'));
          if (selectedSet.has(idx)) {
            selectedSet.delete(idx);
          } else {
            if (selectedSet.size >= msg.keepCount) {
              const first = selectedSet.values().next().value;
              selectedSet.delete(first);
            }
            selectedSet.add(idx);
          }
          renderPicker();
        };
      });

      document.getElementById('btn-remote-ex-confirm').onclick = () => {
        if (selectedSet.size !== msg.keepCount) return;
        sfx.play('click');
        stopTimer();
        overlay.classList.remove('active');
        this.send(CLIENT_MSG.EXCHANGE_CHOICE, { keepIndices: [...selectedSet] });
      };
    };

    renderPicker();
    startTimerRing(
      state.mySeatId,
      Math.max(2000, (msg.deadlineMs || 25000) - 1000),
      null,
      () => document.getElementById('spotlight-timer-fill'),
      true
    );
  }

  handleMatchOver(msg) {
    stopTimer();
    clearTurnArrow();
    const winner = getPlayer(msg.winnerId);
    const humanWon = msg.winnerId === state.mySeatId;
    sfx.play(humanWon ? 'victory' : 'defeat');

    const tray = document.getElementById('bottom-tray');
    tray.innerHTML = `
      <div class="flex flex-col items-center justify-center gap-1.5 h-full">
        <div class="font-display text-xs font-bold ${humanWon ? 'text-amber-300' : 'text-rose-300'}">
          ${humanWon ? 'Victory!' : `${escapeHTML(msg.winnerName)} Wins`}
        </div>
        <div class="grid grid-cols-2 gap-2 w-full max-w-[260px]">
          <button id="btn-end-continue" class="react-btn react-pass h-9 text-xs">Summary</button>
          <button id="btn-end-lobby" class="react-btn react-block h-9 text-xs">Lobby</button>
        </div>
      </div>
    `;
    document.getElementById('btn-end-continue').onclick = () => {
      sfx.play('click');
      openMatchSummaryModal(humanWon, winner);
    };
    document.getElementById('btn-end-lobby').onclick = () => {
      sfx.play('click');
      this.openBoardLobby();
    };
  }
}

export const mpClient = new MultiplayerClient();
