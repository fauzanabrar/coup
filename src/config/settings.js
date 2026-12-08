/**
 * User preferences and animation timing configuration with localStorage persistence.
 */

export const SETTINGS_STORAGE_KEY = 'coup_user_settings_v1';

export const SPEED_SCALE = {
  normal: 1.5,
  fast: 0.5
};

export const AVATAR_OPTIONS = [
  { id: '1', label: 'Ace' },
  { id: '2', label: 'Shinobi' },
  { id: '3', label: 'Mei' },
  { id: '4', label: 'Prof' },
  { id: '5', label: 'Cap' },
  { id: 'BARON', label: 'Baron' },
  { id: 'SHADOW', label: 'Shadow' },
  { id: 'MAGICIAN', label: 'Magician' },
  { id: 'BANDITS', label: 'Bandits' },
  { id: 'COUNTESS', label: 'Countess' }
];

export const AVATAR_IDS = AVATAR_OPTIONS.map(a => a.id);

export function sanitizeAvatarId(value, fallback = '1') {
  const normalized = String(value ?? '').trim();
  if (AVATAR_IDS.includes(normalized)) return normalized;
  const upper = normalized.toUpperCase();
  if (AVATAR_IDS.includes(upper)) return upper;
  return AVATAR_IDS.includes(String(fallback)) ? String(fallback) : '1';
}

export const DEFAULT_SETTINGS = {
  playerName: 'Player 064',
  avatarId: '1',
  sfx: true,
  timerEnabled: true,
  animSpeed: 'normal' // 'normal' (Default = 1.5x), 'fast' (0.5x)
};

function getSafeStorage(storage = null) {
  if (storage) return storage;
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

function sanitizeSetting(key, value, fallback = DEFAULT_SETTINGS[key]) {
  switch (key) {
    case 'playerName': {
      const clean = String(value ?? '').trim().slice(0, 14);
      return clean || fallback;
    }
    case 'avatarId':
      return sanitizeAvatarId(value, fallback);
    case 'sfx':
    case 'timerEnabled':
      return typeof value === 'boolean' ? value : fallback;
    case 'animSpeed':
      return Object.hasOwn(SPEED_SCALE, value) ? value : fallback;
    default:
      return value;
  }
}

export function loadSettings(storage = null) {
  const result = { ...DEFAULT_SETTINGS };
  const store = getSafeStorage(storage);
  if (!store) return result;

  try {
    const raw = store.getItem(SETTINGS_STORAGE_KEY);
    if (!raw) return result;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return result;

    for (const key of Object.keys(DEFAULT_SETTINGS)) {
      result[key] = sanitizeSetting(key, parsed[key], DEFAULT_SETTINGS[key]);
    }
  } catch {
    // Ignore corrupted storage and fall back to defaults
  }
  return result;
}

export function saveSettings(target = settingsData, storage = null) {
  const store = getSafeStorage(storage);
  if (!store) return false;
  try {
    const snapshot = {};
    for (const key of Object.keys(DEFAULT_SETTINGS)) {
      snapshot[key] = sanitizeSetting(key, target[key], DEFAULT_SETTINGS[key]);
    }
    store.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(snapshot));
    return true;
  } catch {
    return false;
  }
}

const settingsData = loadSettings();

export const settings = new Proxy(settingsData, {
  set(target, prop, value) {
    const key = String(prop);
    if (Object.hasOwn(DEFAULT_SETTINGS, key)) {
      target[key] = sanitizeSetting(key, value, target[key]);
      saveSettings(target);
      return true;
    }
    target[prop] = value;
    return true;
  }
});

/** Sync CSS animation custom properties with the selected animation speed. */
export function applySpeedVars() {
  if (typeof document === 'undefined') return;
  const scale = SPEED_SCALE[settings.animSpeed] || SPEED_SCALE.normal;
  document.documentElement.style.setProperty('--card-flight-ms', `${Math.round(900 * scale)}ms`);
  document.documentElement.style.setProperty('--coin-flight-ms', `${Math.round(950 * scale)}ms`);
  document.documentElement.style.setProperty('--arrow-ms', `${Math.round(900 * scale)}ms`);
}

/** Scale a base millisecond duration according to the current speed setting. */
export function scaledMs(baseMs) {
  return Math.round(baseMs * (SPEED_SCALE[settings.animSpeed] || SPEED_SCALE.normal));
}
