/**
 * Central match state and pure state helper functions.
 * Supports both local Solo matches and remote Multiplayer seat rotation.
 */

import { ROLE_ORDER, COPIES_PER_ROLE } from '../config/roles.js';
import { settings, scaledMs } from '../config/settings.js';

export const state = {
  mode: 'solo', // 'solo' | 'online'
  roomCode: null,
  mySeatId: 1,
  matchId: 0,
  deck: [],
  deckCount: null, // Used in online mode where full deck contents stay hidden on the server
  players: [],
  turnIndex: 0,
  turnNumber: 1,
  matchOver: false,
  winnerId: null,
  logs: [],
  stats: { humanChallengesWon: 0, humanChallengesLost: 0 },
  podBadges: {}, // playerId -> { type: 'pass'|'challenge'|'block'|'chat', text }
  turnAction: null, // { actorId, text, tone } — persists on active actor's seat during turn resolution
  calloutHiddenActorId: null, // Temporarily hides landing pill while center callout shrinks toward player
  targetMark: null, // { playerId, label }
  activeTimer: null
};

/** Transient UI interaction promises/contexts tied to the current turn. */
export const uiFlow = {
  pendingHumanResolver: null,
  targetSelectionCtx: null,
  onSelectTarget: null,
  onNewMatch: null,
  onOpenMenu: null,
  onLogUpdated: null,
  onSendEmote: null,
  onSendChat: null,
  onOpenLobby: null
};

/** Shuffle a copy of an array using Fisher-Yates. */
export function shuffleArray(arr) {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

/** Build a fresh shuffled 15-card Coup deck (3 copies per role). */
export function createShuffledDeck() {
  const deck = [];
  ROLE_ORDER.forEach(role => {
    for (let i = 0; i < COPIES_PER_ROLE; i++) {
      deck.push(role);
    }
  });
  return shuffleArray(deck);
}

/** Create initial seats for Solo mode (1 human + 1..4 AI personalities, max 5 players). */
export function createInitialPlayers(playerName = settings.playerName, totalPlayers = 4) {
  const count = Math.min(5, Math.max(2, Number(totalPlayers) || 4));
  const aiRoster = [
    { name: 'Player 09848', personality: 'bluffer' },
    { name: 'Player 09815', personality: 'cautious' },
    { name: 'Player 09844', personality: 'analytical' },
    { name: 'Player 09852', personality: 'bluffer' }
  ];
  const aiAvatars = ['2', '3', '4', '5', '1'].filter(id => id !== settings.avatarId);

  const players = [
    {
      id: 1,
      name: playerName || 'Player 064',
      avatarId: settings.avatarId || '1',
      isHuman: true,
      personality: 'human',
      coins: 0,
      cards: [],
      eliminated: false
    }
  ];
  for (let i = 0; i < count - 1; i++) {
    players.push({
      id: i + 2,
      name: aiRoster[i].name,
      avatarId: aiAvatars[i % aiAvatars.length],
      isHuman: false,
      personality: aiRoster[i].personality,
      coins: 0,
      cards: [],
      eliminated: false
    });
  }
  return players;
}

/** Reset the shared state object for a brand-new Solo match and return the new matchId. */
export function resetStateForNewMatch(totalPlayers = 4) {
  const matchId = state.matchId + 1;
  Object.assign(state, {
    mode: 'solo',
    roomCode: null,
    mySeatId: 1,
    matchId,
    deck: createShuffledDeck(),
    deckCount: null,
    players: createInitialPlayers(settings.playerName, totalPlayers),
    turnIndex: 0,
    turnNumber: 1,
    matchOver: false,
    winnerId: null,
    logs: [],
    stats: { humanChallengesWon: 0, humanChallengesLost: 0 },
    podBadges: {},
    turnAction: null,
    calloutHiddenActorId: null,
    targetMark: null,
    activeTimer: null
  });
  return matchId;
}

/**
 * Map a logical table seat ID (1..5) to a visual UI slot (1..5),
 * rotating the table so the local player (`mySeatId`) always sits at slot 1 (bottom HUD).
 * Online / sparse 5-seat rooms preserve exact seat positions chosen in the board lobby.
 */
export function getVisualSlot(playerId, gameState = state) {
  const myId = gameState.mySeatId || 1;
  const players = gameState.players;
  const usesFiveSeatRing =
    gameState?.mode === 'online' ||
    (Array.isArray(players) && (players.length === 5 || players.some(p => p.id > 4 || p.id !== players.indexOf(p) + 1)));

  if (usesFiveSeatRing) {
    return ((playerId - myId + 5) % 5) + 1;
  }
  return ((playerId - myId + 4) % 4) + 1;
}

export function getPlayer(id, gameState = state) {
  return gameState.players.find(p => p.id === id);
}

export function getLivingPlayers(gameState = state) {
  return gameState.players.filter(p => !p.eliminated);
}

export function getAliveCards(player) {
  return player.cards.filter(c => c.alive);
}

export function hasAliveRole(player, roleId) {
  return player.cards.some(c => c.alive && c.role === roleId);
}

/**
 * Wait for `baseMs` (scaled by animation speed).
 * Rejects with `MATCH_CANCELLED` if the user starts a new match or switches modes mid-delay.
 */
export function delay(baseMs, matchId = state.matchId) {
  return new Promise((resolve, reject) => {
    setTimeout(() => {
      if (state.matchId !== matchId) reject(new Error('MATCH_CANCELLED'));
      else resolve();
    }, scaledMs(baseMs));
  });
}

/** Record an entry in the match log (newest first) and notify UI if listening. */
export function addLog(text, type = 'info') {
  state.logs.unshift({ turn: state.turnNumber, text, type });
  if (uiFlow.onLogUpdated) uiFlow.onLogUpdated();
}

/** Escape untrusted text before inserting into HTML strings. */
export function escapeHTML(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
