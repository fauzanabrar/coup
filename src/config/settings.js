/**
 * User preferences and animation timing configuration.
 */

export const settings = {
  playerName: 'Player 064',
  sfx: true,
  timerEnabled: true,
  animSpeed: 'slow' // 'slow' (Default = 1.5x), 'normal' (1.0x), 'fast' (0.6x)
};

export const SPEED_SCALE = {
  slow: 1.5,
  normal: 1.0,
  fast: 0.6
};

/** Sync CSS animation custom properties with the selected animation speed. */
export function applySpeedVars() {
  const scale = SPEED_SCALE[settings.animSpeed] || 1.5;
  document.documentElement.style.setProperty('--card-flight-ms', `${Math.round(900 * scale)}ms`);
  document.documentElement.style.setProperty('--coin-flight-ms', `${Math.round(950 * scale)}ms`);
  document.documentElement.style.setProperty('--arrow-ms', `${Math.round(900 * scale)}ms`);
}

/** Scale a base millisecond duration according to the current speed setting. */
export function scaledMs(baseMs) {
  return Math.round(baseMs * (SPEED_SCALE[settings.animSpeed] || 1.5));
}
