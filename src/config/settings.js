/**
 * User preferences and animation timing configuration.
 */

export const settings = {
  playerName: 'Player 064',
  sfx: true,
  timerEnabled: true,
  animSpeed: 'slow' // 'slow' (Default = 1.0x), 'normal' (0.7x), 'fast' (0.45x)
};

export const SPEED_SCALE = {
  slow: 1.0,
  normal: 0.7,
  fast: 0.45
};

/** Sync CSS animation custom properties with the selected animation speed. */
export function applySpeedVars() {
  const scale = SPEED_SCALE[settings.animSpeed] || 1.0;
  document.documentElement.style.setProperty('--card-flight-ms', `${Math.round(750 * scale)}ms`);
  document.documentElement.style.setProperty('--coin-flight-ms', `${Math.round(850 * scale)}ms`);
  document.documentElement.style.setProperty('--arrow-ms', `${Math.round(700 * scale)}ms`);
}

/** Scale a base millisecond duration according to the current speed setting. */
export function scaledMs(baseMs) {
  return Math.round(baseMs * (SPEED_SCALE[settings.animSpeed] || 1.0));
}
