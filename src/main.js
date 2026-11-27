/**
 * Application Entry Point.
 * Initializes visual timing variables, syncs settings UI, binds static & lobby handlers, and starts Solo mode
 * (or pre-opens the Online Lobby if an invite link ?room=CODE is present).
 */

import { applySpeedVars } from './config/settings.js';
import { bindStaticUI, syncAudioButtons, syncTimerToggle, syncSpeedButtons } from './ui/modals.js';
import { bindLobbyUI, openLobbyModal } from './ui/lobbyModal.js';
import { startNewMatch } from './game/matchController.js';

window.addEventListener('load', () => {
  applySpeedVars();
  bindStaticUI({ onNewMatch: startNewMatch });
  bindLobbyUI({ onSwitchToSolo: startNewMatch });
  syncAudioButtons();
  syncTimerToggle();
  syncSpeedButtons();
  startNewMatch();

  const roomCode = new URLSearchParams(window.location.search).get('room');
  if (roomCode) {
    openLobbyModal(roomCode);
  }
});
