/**
 * Client-side WebSocket controller for Online Multiplayer Coup.
 * Listens to authoritative server events and drives UI renderers/prompts without running a competing turn loop.
 */

import { settings } from '../config/settings.js';
import { CLIENT_MSG, SERVER_MSG } from './protocol.js';
import { state, uiFlow, getPlayer, escapeHTML } from '../state/gameState.js';
import { sfx } from '../audio/soundEngine.js';
import { setActionBanner } from '../ui/banner.js';
import {
  renderChallengeSpotlightView,
  renderTerminateWaitView,
  renderTerminateSlamView,
  mountSacrificePicker,
  mountExchangePicker
} from '../ui/spotlightViews.js';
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
const TAB_STORAGE_KEY = 'coup_tab_multiplayer_session';
const SESSION_MAX_AGE_MS = 6 * 60 * 60 * 1000;

class MultiplayerClient {
  constructor() {
    this.ws = null;
    this.connectPromise = null;
    this.connected = false;
    this.heartbeatId = null;
    this.mySeatId = 1;
    this.roomCode = null;
    this.playerToken = null;
    this.lobby = null;
    this.rejoinInfo = null;
    this.reconnectTimerId = null;
    this.reconnectAttempt = 0;
    this.reconnectWaiter = null;
    this.roomList = [];
    this.roomListLoaded = false;
    this.errorMsg = '';
    this.showingBoardLobby = false;
    this.onLobbyChange = null;
    this.onBoardLobbyRender = null;
    this.onMainMenuRefresh = null;
    this.onRoomListChange = null;
    this.onSwitchToSolo = null;
  }

  getTabSession() {
    try {
      const raw = sessionStorage.getItem(TAB_STORAGE_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  }

  getSession() {
    const tabSession = this.getTabSession();
    if (tabSession?.roomCode && tabSession?.playerToken) {
      return tabSession;
    }
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (!parsed?.roomCode || !parsed?.playerToken) return null;
      if (parsed.savedAt && Date.now() - parsed.savedAt > SESSION_MAX_AGE_MS) {
        localStorage.removeItem(STORAGE_KEY);
        return null;
      }
      return parsed;
    } catch {
      return null;
    }
  }

  saveSession(roomCode, playerToken) {
    const payload = JSON.stringify({ roomCode, playerToken, savedAt: Date.now() });
    try {
      sessionStorage.setItem(TAB_STORAGE_KEY, payload);
    } catch (_) {}
    try {
      localStorage.setItem(STORAGE_KEY, payload);
    } catch (_) {}
    this.rejoinInfo = null;
  }

  clearSession() {
    this.rejoinInfo = null;
    try {
      sessionStorage.removeItem(TAB_STORAGE_KEY);
    } catch (_) {}
    try {
      localStorage.removeItem(STORAGE_KEY);
    } catch (_) {}
  }

  connect({ silent = false } = {}) {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      return Promise.resolve();
    }
    if (this.connectPromise) {
      return this.connectPromise;
    }

    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const wsUrl = `${proto}//${window.location.host}/ws`;

    this.connectPromise = new Promise((resolve, reject) => {
      const ws = new WebSocket(wsUrl);
      this.ws = ws;
      let settled = false;

      ws.onopen = () => {
        settled = true;
        this.connectPromise = null;
        this.connected = true;
        if (!silent) this.errorMsg = '';
        this.startHeartbeat();
        this.notifyLobby();
        this.notifyRoomList();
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
        this.connectPromise = null;
        if (!silent) {
          this.errorMsg = 'Unable to connect to multiplayer server.';
          this.notifyLobby();
        }
        this.notifyRoomList();
        if (!settled) {
          settled = true;
          reject(new Error('WS_CONNECT_ERROR'));
        }
      };

      ws.onclose = () => {
        this.connectPromise = null;
        this.connected = false;
        this.stopHeartbeat();
        this.notifyLobby();
        this.notifyRoomList();
        if (!settled) {
          settled = true;
          reject(new Error('WS_CLOSED'));
        }
        if (this.roomCode && this.playerToken) {
          this.scheduleAutoReconnect();
        }
      };
    });

    return this.connectPromise;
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

  async refreshRoomList({ silent = true } = {}) {
    try {
      const res = await fetch('/rooms', { cache: 'no-store' });
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data?.rooms)) {
          this.roomList = data.rooms;
          this.roomListLoaded = true;
          this.notifyRoomList();
        }
      }
    } catch (_) {
      // Fallback to WebSocket room list below
    }

    try {
      await this.connect({ silent });
      this.send(CLIENT_MSG.LIST_ROOMS);
    } catch (_) {
      // Keep current roomList state; UI will show offline/retry if needed
    }
  }

  async createRoom(playerName, isPrivate = false, avatarId = settings.avatarId) {
    this.errorMsg = '';
    await this.connect();
    this.send(CLIENT_MSG.CREATE_ROOM, { playerName, isPrivate: Boolean(isPrivate), avatarId });
  }

  async quickPlay(playerName, avatarId = settings.avatarId) {
    this.errorMsg = '';
    await this.connect();
    this.send(CLIENT_MSG.QUICK_PLAY, { playerName, avatarId });
  }

  async joinRoom(roomCode, playerName, avatarId = settings.avatarId) {
    this.errorMsg = '';
    await this.connect();
    const tabSaved = this.getTabSession();
    const token = tabSaved && tabSaved.roomCode === roomCode.toUpperCase() ? tabSaved.playerToken : null;
    this.send(CLIENT_MSG.JOIN_ROOM, { roomCode, playerName, playerToken: token, avatarId });
  }

  async checkRejoinAvailability() {
    if (this.roomCode) {
      this.rejoinInfo = null;
      return null;
    }
    const saved = this.getSession();
    if (!saved?.roomCode || !saved?.playerToken) {
      this.rejoinInfo = null;
      return null;
    }
    try {
      const res = await fetch(
        `/session?roomCode=${encodeURIComponent(saved.roomCode)}&token=${encodeURIComponent(saved.playerToken)}`,
        { cache: 'no-store' }
      );
      if (!res.ok) return null;
      const info = await res.json();
      if (!info?.valid) {
        this.clearSession();
        return null;
      }
      if (!info.canRejoin) {
        this.rejoinInfo = null;
        return info;
      }
      this.rejoinInfo = { ...info, roomCode: saved.roomCode, playerToken: saved.playerToken };
      return this.rejoinInfo;
    } catch (_) {
      return null;
    }
  }

  async reconnectSavedSession({ silent = false } = {}) {
    const saved = this.getSession();
    if (!saved?.roomCode || !saved?.playerToken) return false;
    await this.connect({ silent });
    this.send(CLIENT_MSG.RECONNECT, { roomCode: saved.roomCode, playerToken: saved.playerToken });
    return true;
  }

  stopReconnectLoop() {
    if (this.reconnectTimerId) {
      clearTimeout(this.reconnectTimerId);
      this.reconnectTimerId = null;
    }
  }

  resolveReconnectWaiter(success) {
    if (this.reconnectWaiter) {
      const done = this.reconnectWaiter;
      this.reconnectWaiter = null;
      done(Boolean(success));
    }
  }

  waitForReconnectResult(timeoutMs = 4000) {
    return new Promise(resolve => {
      const tid = setTimeout(() => {
        if (this.reconnectWaiter) {
          this.reconnectWaiter = null;
          resolve(false);
        }
      }, timeoutMs);
      this.reconnectWaiter = ok => {
        clearTimeout(tid);
        resolve(ok);
      };
    });
  }

  scheduleAutoReconnect() {
    if (this.reconnectTimerId || this.connected || !this.roomCode || !this.playerToken) return;
    if (this.reconnectAttempt >= 12) {
      if (!this.showingBoardLobby && state.mode === 'online') {
        renderBottomTrayWaiting('Connection lost. Open Home to retry.');
      }
      return;
    }

    if (!this.showingBoardLobby && state.mode === 'online') {
      renderBottomTrayWaiting('Connection lost. Reconnecting...');
    }
    const waitMs = Math.min(4000, 800 + this.reconnectAttempt * 600);
    this.reconnectAttempt += 1;

    this.reconnectTimerId = setTimeout(async () => {
      this.reconnectTimerId = null;
      if (!this.roomCode || !this.playerToken || this.connected) return;
      try {
        await this.connect({ silent: true });
        if (this.roomCode && this.playerToken) {
          this.send(CLIENT_MSG.RECONNECT, { roomCode: this.roomCode, playerToken: this.playerToken });
        }
      } catch (_) {
        this.scheduleAutoReconnect();
      }
    }, waitMs);
  }

  async restoreSessionOnLoad() {
    const info = await this.checkRejoinAvailability();
    if (!info?.canRejoin) {
      this.notifyLobby();
      return false;
    }

    renderBottomTrayWaiting(`Rejoining ${info.roomCode}...`);
    const resultPromise = this.waitForReconnectResult(4000);
    try {
      const sent = await this.reconnectSavedSession({ silent: true });
      if (!sent) {
        this.resolveReconnectWaiter(false);
        return false;
      }
      return await resultPromise;
    } catch (_) {
      this.resolveReconnectWaiter(false);
      return false;
    }
  }

  setRoomPrivacy(isPrivate) {
    if (!this.lobby || this.lobby.hostSeatId !== this.mySeatId) return;
    this.send(CLIENT_MSG.SET_ROOM_OPTIONS, { isPrivate: Boolean(isPrivate) });
  }

  changeSeat(seatId) {
    this.send(CLIENT_MSG.CHANGE_SEAT, { seatId });
  }

  updateProfile(playerName = settings.playerName, avatarId = settings.avatarId) {
    if (!this.roomCode) return;
    this.send(CLIENT_MSG.UPDATE_PROFILE, { playerName, avatarId });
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

  closeActiveOverlays() {
    ['spotlight-overlay', 'summary-overlay', 'lobby-overlay', 'join-code-overlay', 'main-menu-overlay'].forEach(id => {
      document.getElementById(id)?.classList.remove('active');
    });
  }

  resetRoomState({ bumpMatchId = false } = {}) {
    this.stopReconnectLoop();
    this.reconnectAttempt = 0;
    this.roomCode = null;
    this.playerToken = null;
    this.lobby = null;
    this.showingBoardLobby = false;
    this.clearSession();
    state.mode = 'solo';
    state.roomCode = null;
    state.players = [];
    if (bumpMatchId) state.matchId += 1;
    stopTimer();
    clearTurnArrow();
    closeTargetSelection();
    const centerHub = document.getElementById('center-hub');
    if (centerHub) centerHub.style.display = '';
    const centerCard = document.getElementById('lobby-center-card');
    if (centerCard) centerCard.classList.add('hidden');
  }

  leaveRoom(silentSwitch = false) {
    this.resolveReconnectWaiter(false);
    this.send(CLIENT_MSG.LEAVE_ROOM);
    this.resetRoomState({ bumpMatchId: true });
    this.notifyLobby();
    if (!silentSwitch && this.onSwitchToSolo) this.onSwitchToSolo();
  }

  notifyRoomList() {
    if (this.onRoomListChange && document.getElementById('main-menu-overlay')?.classList.contains('active')) {
      this.onRoomListChange();
    }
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

    this.closeActiveOverlays();

    uiFlow.onSendEmote = emote => this.send(CLIENT_MSG.SEND_EMOTE, { emote });
    uiFlow.onSendChat = msg => this.send(CLIENT_MSG.SEND_CHAT, { msg });

    if (this.onBoardLobbyRender) this.onBoardLobbyRender();
    return true;
  }

  enterOnlineMode(roomCode, mySeatId, remoteMatchId = null) {
    // Bump matchId to cleanly cancel any running local Solo match loop
    this.showingBoardLobby = false;
    state.matchId = remoteMatchId ?? (state.matchId + 1);
    state.mode = 'online';
    state.roomCode = roomCode;
    state.mySeatId = mySeatId;
    uiFlow.pendingHumanResolver = null;
    stopTimer();
    clearTurnArrow();
    closeTargetSelection();
    this.closeActiveOverlays();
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

      case SERVER_MSG.ROOM_LIST:
        this.roomList = Array.isArray(msg.rooms) ? msg.rooms : [];
        this.roomListLoaded = true;
        this.notifyRoomList();
        break;

      case SERVER_MSG.ERROR: {
        this.errorMsg = msg.message || 'Server error';
        const isExpiredSession = /session expired|no longer exists|reconnect window expired/i.test(this.errorMsg);
        if (isExpiredSession) {
          const hadRoom = Boolean(this.roomCode);
          this.resetRoomState();
          if (hadRoom && uiFlow.onOpenMenu) uiFlow.onOpenMenu();
        }
        this.resolveReconnectWaiter(false);
        this.notifyLobby();
        break;
      }

      case SERVER_MSG.ROOM_JOINED:
        this.stopReconnectLoop();
        this.reconnectAttempt = 0;
        this.roomCode = msg.roomCode;
        this.mySeatId = msg.mySeatId;
        this.playerToken = msg.playerToken;
        this.lobby = msg.lobby;
        this.errorMsg = '';
        this.saveSession(msg.roomCode, msg.playerToken);
        if (!msg.lobby?.inMatch) {
          this.openBoardLobby();
        } else {
          this.showingBoardLobby = false;
          this.closeActiveOverlays();
        }
        this.resolveReconnectWaiter(true);
        this.notifyLobby();
        break;

      case SERVER_MSG.SEAT_CHANGED:
        this.mySeatId = msg.mySeatId;
        state.mySeatId = msg.mySeatId;
        if (msg.lobby) this.lobby = msg.lobby;
        this.errorMsg = '';
        this.notifyLobby();
        break;

      case SERVER_MSG.LOBBY_UPDATE:
        this.lobby = msg;
        this.errorMsg = '';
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
        this.resolveReconnectWaiter(false);
        if (msg.reason === 'Left room.' && !this.roomCode) {
          this.stopReconnectLoop();
          this.reconnectAttempt = 0;
          break;
        }
        this.resetRoomState();
        if (msg.reason && msg.reason !== 'Left room.') {
          this.errorMsg = msg.reason;
        }
        this.notifyLobby();
        if (uiFlow.onOpenMenu && msg.reason && msg.reason !== 'Left room.') {
          document.getElementById('lobby-overlay')?.classList.remove('active');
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
      content.innerHTML = renderChallengeSpotlightView({
        challengerName: msg.challengerName,
        defenderName: msg.defenderName,
        contextLabel: msg.contextLabel,
        claimedRole: msg.claimedRole,
        cards: msg.cardsMeta.map((c, idx) =>
          idx === msg.revealIdx && msg.revealedRole ? { alive: true, role: msg.revealedRole } : c
        ),
        revealIdx: msg.revealIdx,
        showWinStamp: msg.showWinStamp
      });
      return;
    }

    if (msg.mode === 'TERMINATE_WAIT') {
      content.innerHTML = renderTerminateWaitView({
        headline: msg.headline,
        subline: msg.subline,
        victimName: msg.victimName,
        cards: msg.cardsMeta,
        revealAliveCards: false
      });
      return;
    }

    if (msg.mode === 'TERMINATE_SLAM') {
      content.innerHTML = renderTerminateSlamView({
        headline: msg.headline,
        victimName: msg.victimName,
        lostRole: msg.lostRole,
        chosenIdx: msg.chosenIdx,
        cards: msg.cardsMeta,
        revealAliveCards: false
      });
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

    mountSacrificePicker(content, {
      headline: msg.headline,
      subline: msg.subline,
      cards: msg.cards,
      showTimer: true,
      onConfirm: cardIndex => {
        stopTimer();
        this.send(CLIENT_MSG.SACRIFICE_CHOICE, { cardIndex });
      }
    });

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

    const handCount = typeof msg.handCount === 'number' ? msg.handCount : Math.max(0, msg.pool.length - 2);
    mountExchangePicker(content, {
      pool: msg.pool,
      handCount,
      keepCount: msg.keepCount,
      showTimer: true,
      onConfirm: selectedSet => {
        stopTimer();
        overlay.classList.remove('active');
        this.send(CLIENT_MSG.EXCHANGE_CHOICE, { keepIndices: [...selectedSet] });
      }
    });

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
