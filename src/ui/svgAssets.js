/**
 * Custom inline SVG artwork for character portraits, player avatars, coins, and crosshairs.
 */

let svgUidCounter = 0;

export function getRolePortraitSVG(roleId, { viewBox = '0 0 120 140', preserveAspectRatio = 'xMidYMid meet' } = {}) {
  const uid = ++svgUidCounter;
  switch (roleId) {
    case 'BARON': {
      const gid = `g-baron-${uid}`;
      return `
        <svg viewBox="${viewBox}" preserveAspectRatio="${preserveAspectRatio}" class="w-full h-full block">
          <defs><linearGradient id="${gid}" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#60a5fa"/><stop offset="100%" stop-color="#1e3a8a"/></linearGradient></defs>
          <rect width="120" height="140" fill="url(#${gid})"/>
          <circle cx="60" cy="64" r="46" fill="#93c5fd" opacity="0.22"/>
          <path d="M16 140 C18 100 35 90 60 90 C85 90 102 100 104 140 Z" fill="#172554" stroke="#0f172a" stroke-width="2.5"/>
          <path d="M40 94 L60 126 L80 94 Z" fill="#f8fafc"/>
          <path d="M52 94 L68 94 L64 118 L56 118 Z" fill="#ffffff" stroke="#cbd5e1" stroke-width="1.5"/>
          <circle cx="60" cy="106" r="4.5" fill="#facc15" stroke="#92400e" stroke-width="1.5"/>
          <ellipse cx="60" cy="68" rx="23" ry="25" fill="#fed7aa" stroke="#7c2d12" stroke-width="2"/>
          <path d="M48 77 Q54 73 60 76 Q66 73 72 77" fill="none" stroke="#451a03" stroke-width="2.6" stroke-linecap="round"/>
          <path d="M54 83 Q62 86 68 82" fill="none" stroke="#7c2d12" stroke-width="2" stroke-linecap="round"/>
          <circle cx="51" cy="65" r="3" fill="#1e293b"/>
          <circle cx="69" cy="65" r="3" fill="#1e293b"/>
          <circle cx="69" cy="65" r="8" fill="#bae6fd" fill-opacity="0.35" stroke="#facc15" stroke-width="2.4"/>
          <path d="M77 67 Q83 80 78 96" fill="none" stroke="#facc15" stroke-width="1.6"/>
          <path d="M28 48 Q60 55 92 48 L92 42 Q60 47 28 42 Z" fill="#1d4ed8" stroke="#0f172a" stroke-width="2.2"/>
          <path d="M38 45 L42 12 Q60 6 78 12 L82 45 Z" fill="#2563eb" stroke="#0f172a" stroke-width="2.2"/>
          <rect x="40" y="34" width="40" height="8" rx="2" fill="#facc15" stroke="#92400e" stroke-width="1.5"/>
          <circle cx="20" cy="30" r="6" fill="#fde047" stroke="#a16207" stroke-width="1.5"/>
          <circle cx="101" cy="34" r="5" fill="#fde047" stroke="#a16207" stroke-width="1.5"/>
        </svg>`;
    }
    case 'SHADOW': {
      const gid = `g-shadow-${uid}`;
      return `
        <svg viewBox="${viewBox}" preserveAspectRatio="${preserveAspectRatio}" class="w-full h-full block">
          <defs><linearGradient id="${gid}" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#34d399"/><stop offset="100%" stop-color="#064e3b"/></linearGradient></defs>
          <rect width="120" height="140" fill="url(#${gid})"/>
          <circle cx="60" cy="62" r="46" fill="#6ee7b7" opacity="0.18"/>
          <path d="M22 24 L42 54 L36 58 L16 28 Z" fill="#e2e8f0" stroke="#1e293b" stroke-width="2"/>
          <path d="M98 24 L78 54 L84 58 L104 28 Z" fill="#e2e8f0" stroke="#1e293b" stroke-width="2"/>
          <path d="M14 140 C16 96 34 86 60 86 C86 86 104 96 106 140 Z" fill="#0f2f24" stroke="#022c22" stroke-width="2.5"/>
          <path d="M28 74 C26 30 40 16 60 16 C80 16 94 30 92 74 C86 90 34 90 28 74 Z" fill="#15803d" stroke="#052e16" stroke-width="2.6"/>
          <ellipse cx="60" cy="59" rx="22" ry="20" fill="#0f172a"/>
          <path d="M44 56 L55 59 L45 63 Z" fill="#fbbf24"/>
          <path d="M76 56 L65 59 L75 63 Z" fill="#fbbf24"/>
          <path d="M35 67 Q60 76 85 67 L88 94 Q60 104 32 94 Z" fill="#ea580c" stroke="#7c2d12" stroke-width="2.2"/>
          <polygon points="60,26 66,35 60,44 54,35" fill="#fbbf24" stroke="#78350f" stroke-width="1.6"/>
        </svg>`;
    }
    case 'MAGICIAN': {
      const gid = `g-magician-${uid}`;
      return `
        <svg viewBox="${viewBox}" preserveAspectRatio="${preserveAspectRatio}" class="w-full h-full block">
          <defs><linearGradient id="${gid}" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#c084fc"/><stop offset="100%" stop-color="#4c1d95"/></linearGradient></defs>
          <rect width="120" height="140" fill="url(#${gid})"/>
          <circle cx="60" cy="60" r="44" fill="#f5d0fe" opacity="0.22"/>
          <line x1="22" y1="26" x2="32" y2="136" stroke="#78350f" stroke-width="5.5" stroke-linecap="round"/>
          <circle cx="22" cy="24" r="10" fill="#fde047" stroke="#a21caf" stroke-width="2.5"/>
          <circle cx="22" cy="24" r="4" fill="#ffffff"/>
          <path d="M22 140 C26 98 40 88 62 88 C84 88 98 98 102 140 Z" fill="#6b21a8" stroke="#3b0764" stroke-width="2.5"/>
          <path d="M46 92 L62 118 L78 92 Z" fill="#f0abfc"/>
          <path d="M30 70 C28 32 42 16 62 16 C82 16 96 32 94 70 Q62 88 30 70 Z" fill="#a855f7" stroke="#3b0764" stroke-width="2.5"/>
          <path d="M40 50 Q62 38 84 50 Q84 78 62 86 Q40 78 40 50 Z" fill="#fdf4ff" stroke="#581c87" stroke-width="2.2"/>
          <ellipse cx="52" cy="60" rx="5" ry="3.5" fill="#9333ea"/>
          <ellipse cx="72" cy="60" rx="5" ry="3.5" fill="#9333ea"/>
          <circle cx="52" cy="59.5" r="1.6" fill="#ffffff"/>
          <circle cx="72" cy="59.5" r="1.6" fill="#ffffff"/>
          <polygon points="62,42 66,48 62,54 58,48" fill="#ec4899"/>
          <path d="M98 22 L100 28 L106 30 L100 32 L98 38 L96 32 L90 30 L96 28 Z" fill="#fef08a"/>
        </svg>`;
    }
    case 'BANDITS': {
      const gid = `g-bandits-${uid}`;
      return `
        <svg viewBox="${viewBox}" preserveAspectRatio="${preserveAspectRatio}" class="w-full h-full block">
          <defs><linearGradient id="${gid}" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#f87171"/><stop offset="100%" stop-color="#7f1d1d"/></linearGradient></defs>
          <rect width="120" height="140" fill="url(#${gid})"/>
          <circle cx="60" cy="66" r="45" fill="#fca5a5" opacity="0.22"/>
          <path d="M16 140 C18 98 36 88 60 88 C84 88 102 98 104 140 Z" fill="#451a03" stroke="#1c1917" stroke-width="2.5"/>
          <path d="M32 82 Q60 98 88 82 L84 114 Q60 124 36 114 Z" fill="#dc2626" stroke="#7f1d1d" stroke-width="2.2"/>
          <ellipse cx="60" cy="66" rx="22" ry="23" fill="#fed7aa" stroke="#7c2d12" stroke-width="2"/>
          <path d="M38 58 Q60 54 82 58 L80 69 Q67 72 60 66 Q53 72 40 69 Z" fill="#1e293b"/>
          <circle cx="50" cy="63" r="3" fill="#fef08a"/>
          <circle cx="70" cy="63" r="3" fill="#fef08a"/>
          <path d="M51 77 Q60 83 70 76" fill="none" stroke="#7c2d12" stroke-width="2.4" stroke-linecap="round"/>
          <path d="M78 36 C96 14 108 16 102 36 C94 42 84 42 78 36 Z" fill="#fde047" stroke="#a16207" stroke-width="2"/>
          <path d="M22 48 Q60 36 98 48 Q60 56 22 48 Z" fill="#991b1b" stroke="#450a0a" stroke-width="2.2"/>
          <path d="M38 45 C40 24 80 24 82 45 Z" fill="#b91c1c" stroke="#450a0a" stroke-width="2.2"/>
          <rect x="40" y="38" width="40" height="6" rx="2" fill="#facc15"/>
        </svg>`;
    }
    case 'COUNTESS':
    default: {
      const gid = `g-countess-${uid}`;
      return `
        <svg viewBox="${viewBox}" preserveAspectRatio="${preserveAspectRatio}" class="w-full h-full block">
          <defs><linearGradient id="${gid}" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#f472b6"/><stop offset="100%" stop-color="#831843"/></linearGradient></defs>
          <rect width="120" height="140" fill="url(#${gid})"/>
          <circle cx="60" cy="62" r="45" fill="#fbcfe8" opacity="0.22"/>
          <path d="M28 96 C24 44 36 26 60 26 C84 26 96 44 92 96 Z" fill="#4c1d24" stroke="#2a0a10" stroke-width="2.2"/>
          <path d="M18 140 C22 100 38 90 60 90 C82 90 98 100 102 140 Z" fill="#be123c" stroke="#4c0519" stroke-width="2.5"/>
          <path d="M40 94 Q60 112 80 94 L76 140 L44 140 Z" fill="#fda4af" opacity="0.45"/>
          <path d="M46 93 Q60 104 74 93" fill="none" stroke="#fde047" stroke-width="2.4"/>
          <polygon points="60,97 65,104 60,111 55,104" fill="#e11d48" stroke="#fde047" stroke-width="1.5"/>
          <ellipse cx="60" cy="66" rx="21" ry="23" fill="#ffedd5" stroke="#9a3412" stroke-width="1.8"/>
          <circle cx="51" cy="64" r="3" fill="#311021"/>
          <circle cx="69" cy="64" r="3" fill="#311021"/>
          <ellipse cx="44" cy="71" rx="4" ry="2.2" fill="#fb7185" opacity="0.45"/>
          <ellipse cx="76" cy="71" rx="4" ry="2.2" fill="#fb7185" opacity="0.45"/>
          <path d="M54 77 Q60 81 66 77" fill="none" stroke="#be123c" stroke-width="2.2" stroke-linecap="round"/>
          <path d="M38 42 L42 20 L52 32 L60 14 L68 32 L78 20 L82 42 Z" fill="#facc15" stroke="#92400e" stroke-width="2.2" stroke-linejoin="round"/>
          <circle cx="60" cy="31" r="4" fill="#e11d48" stroke="#fff" stroke-width="1"/>
        </svg>`;
    }
  }
}

export function getRoleIconMini(roleId) {
  const emojis = { BARON: '🎩', SHADOW: '🗡️', MAGICIAN: '✨', BANDITS: '🎭', COUNTESS: '👑' };
  return `<span class="inline-flex items-center justify-center text-[9px] leading-none">${emojis[roleId] || '🃏'}</span>`;
}

export function getPlayerAvatarSVG(avatarOrSeatId) {
  const key = String(avatarOrSeatId ?? '1');
  if (['BARON', 'SHADOW', 'MAGICIAN', 'BANDITS', 'COUNTESS'].includes(key)) {
    return getRolePortraitSVG(key, { viewBox: '0 4 120 120', preserveAspectRatio: 'xMidYMin slice' });
  }
  switch (key) {
    case '1':
      return `
        <svg viewBox="0 0 80 80" class="w-full h-full">
          <rect width="80" height="80" fill="#dbeafe"/>
          <path d="M12 80 C16 58 28 52 40 52 C52 52 64 58 68 80 Z" fill="#ef4444"/>
          <path d="M30 54 L40 66 L50 54 Z" fill="#ffffff"/>
          <circle cx="40" cy="38" r="19" fill="#fed7aa" stroke="#9a3412" stroke-width="2"/>
          <path d="M20 34 C22 14 58 14 60 34 C54 24 28 24 20 34 Z" fill="#5c3317"/>
          <circle cx="33" cy="38" r="2.6" fill="#1e293b"/>
          <circle cx="47" cy="38" r="2.6" fill="#1e293b"/>
          <path d="M33 46 Q40 53 48 45" fill="none" stroke="#9a3412" stroke-width="2.4" stroke-linecap="round"/>
        </svg>`;
    case '2':
      return `
        <svg viewBox="0 0 80 80" class="w-full h-full">
          <rect width="80" height="80" fill="#dcfce7"/>
          <path d="M12 80 C16 58 28 52 40 52 C52 52 64 58 68 80 Z" fill="#334155"/>
          <circle cx="40" cy="39" r="18" fill="#ffedd5" stroke="#9a3412" stroke-width="2"/>
          <path d="M19 37 C18 14 62 14 61 37 L54 27 L42 33 L30 26 Z" fill="#10b981" stroke="#065f46" stroke-width="1.5"/>
          <rect x="22" y="24" width="36" height="6" rx="3" fill="#f8fafc" stroke="#cbd5e1" stroke-width="1"/>
          <circle cx="33" cy="40" r="2.5" fill="#0f172a"/>
          <circle cx="47" cy="40" r="2.5" fill="#0f172a"/>
          <path d="M35 48 Q40 51 46 47" fill="none" stroke="#7c2d12" stroke-width="2.2" stroke-linecap="round"/>
        </svg>`;
    case '3':
      return `
        <svg viewBox="0 0 80 80" class="w-full h-full">
          <rect width="80" height="80" fill="#fce7f3"/>
          <path d="M12 80 C16 58 28 52 40 52 C52 52 64 58 68 80 Z" fill="#ec4899"/>
          <circle cx="22" cy="28" r="10" fill="#f472b6" stroke="#9d174d" stroke-width="1.8"/>
          <circle cx="58" cy="28" r="10" fill="#f472b6" stroke="#9d174d" stroke-width="1.8"/>
          <circle cx="40" cy="39" r="18" fill="#ffedd5" stroke="#9a3412" stroke-width="2"/>
          <path d="M22 36 C24 16 56 16 58 36 C48 28 32 28 22 36 Z" fill="#f472b6" stroke="#9d174d" stroke-width="1.5"/>
          <circle cx="33" cy="39" r="2.6" fill="#311021"/>
          <circle cx="47" cy="39" r="2.6" fill="#311021"/>
          <path d="M34 47 Q40 52 46 47" fill="none" stroke="#be123c" stroke-width="2.2" stroke-linecap="round"/>
        </svg>`;
    case '4':
      return `
        <svg viewBox="0 0 80 80" class="w-full h-full">
          <rect width="80" height="80" fill="#fef3c7"/>
          <path d="M12 80 C16 58 28 52 40 52 C52 52 64 58 68 80 Z" fill="#7c3aed"/>
          <circle cx="40" cy="39" r="18" fill="#fed7aa" stroke="#9a3412" stroke-width="2"/>
          <path d="M21 35 C22 14 58 14 59 35 Q48 24 21 35 Z" fill="#78350f"/>
          <rect x="26" y="34" width="12" height="9" rx="3" fill="#ffffffaa" stroke="#1e293b" stroke-width="2"/>
          <rect x="42" y="34" width="12" height="9" rx="3" fill="#ffffffaa" stroke="#1e293b" stroke-width="2"/>
          <line x1="38" y1="38" x2="42" y2="38" stroke="#1e293b" stroke-width="2"/>
          <circle cx="32" cy="38.5" r="2" fill="#0f172a"/>
          <circle cx="48" cy="38.5" r="2" fill="#0f172a"/>
          <path d="M35 49 Q41 52 46 48" fill="none" stroke="#7c2d12" stroke-width="2" stroke-linecap="round"/>
        </svg>`;
    case '5':
    default:
      return `
        <svg viewBox="0 0 80 80" class="w-full h-full">
          <rect width="80" height="80" fill="#ccfbf1"/>
          <path d="M12 80 C16 58 28 52 40 52 C52 52 64 58 68 80 Z" fill="#0f766e"/>
          <path d="M30 53 L40 66 L50 53 Z" fill="#f59e0b"/>
          <circle cx="40" cy="39" r="18" fill="#fed7aa" stroke="#9a3412" stroke-width="2"/>
          <path d="M18 33 L62 33 L56 20 L24 20 Z" fill="#1e293b" stroke="#0f172a" stroke-width="2"/>
          <rect x="24" y="29" width="32" height="4" rx="2" fill="#f59e0b"/>
          <circle cx="33" cy="40" r="2.5" fill="#0f172a"/>
          <circle cx="47" cy="40" r="2.5" fill="#0f172a"/>
          <path d="M34 48 Q40 52 46 47" fill="none" stroke="#7c2d12" stroke-width="2.2" stroke-linecap="round"/>
        </svg>`;
  }
}

export function getCoinSVG(size = 13) {
  return `
    <svg width="${size}" height="${size}" viewBox="0 0 24 24" class="inline-block shrink-0">
      <circle cx="12" cy="12" r="10.5" fill="#facc15" stroke="#a16207" stroke-width="2"/>
      <circle cx="12" cy="12" r="7" fill="#fef08a" stroke="#ca8a04" stroke-width="1.4"/>
      <circle cx="9.5" cy="10.5" r="1.3" fill="#854d0e"/>
      <circle cx="14.5" cy="10.5" r="1.3" fill="#854d0e"/>
      <path d="M9.5 14 Q12 16.3 14.5 14" fill="none" stroke="#854d0e" stroke-width="1.5" stroke-linecap="round"/>
    </svg>`;
}

export function getCrosshairSVG() {
  return `
    <svg viewBox="0 0 80 80" class="w-full h-full">
      <circle cx="40" cy="40" r="30" fill="none" stroke="#ef4444" stroke-width="4" stroke-dasharray="12 6"/>
      <circle cx="40" cy="40" r="14" fill="none" stroke="#ef4444" stroke-width="3"/>
      <line x1="40" y1="4" x2="40" y2="22" stroke="#ef4444" stroke-width="4" stroke-linecap="round"/>
      <line x1="40" y1="58" x2="40" y2="76" stroke="#ef4444" stroke-width="4" stroke-linecap="round"/>
      <line x1="4" y1="40" x2="22" y2="40" stroke="#ef4444" stroke-width="4" stroke-linecap="round"/>
      <line x1="58" y1="40" x2="76" y2="40" stroke="#ef4444" stroke-width="4" stroke-linecap="round"/>
    </svg>`;
}

export function getCardBackDiamondSVG(width = 26, height = 34, strokeWidth = 2) {
  return `
    <svg width="${width}" height="${height}" viewBox="0 0 28 36">
      <polygon points="14,2 26,18 14,34 2,18" fill="#f7c852" stroke="#9e620d" stroke-width="${strokeWidth}"/>
    </svg>`;
}
