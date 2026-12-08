/**
 * Application Entry Point.
 * Initializes visual timing variables, syncs settings UI, binds static, main menu, and lobby handlers,
 * and opens the Main Menu (plus pre-opening the Online Lobby if ?room=CODE invite link is present).
 */

import { mpClient } from './network/multiplayerClient.js';
import { applySpeedVars } from './config/settings.js';
import { bindStaticUI, syncAudioButtons, syncTimerToggle, syncSpeedButtons, renderAvatarPicker } from './ui/modals.js';
import { bindMainMenuUI, openMainMenu } from './ui/mainMenu.js';
import { bindLobbyUI } from './ui/lobbyModal.js';
import { startNewMatch } from './game/matchController.js';

window.addEventListener('load', async () => {
  applySpeedVars();
  bindStaticUI({ onNewMatch: startNewMatch });
  bindMainMenuUI();
  bindLobbyUI({ onSwitchToSolo: () => openMainMenu() });
  syncAudioButtons();
  syncTimerToggle();
  syncSpeedButtons();
  renderAvatarPicker();

  const roomCode = new URLSearchParams(window.location.search).get('room') || '';
  if (!roomCode && mpClient.getSession()) {
    const rejoined = await mpClient.restoreSessionOnLoad();
    if (rejoined) return;
  }
  openMainMenu(roomCode);
});
