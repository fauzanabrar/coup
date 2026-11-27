/**
 * Shared HTML template helpers for face-up role cards, face-down card backs, and mini AI cards.
 */

import { ROLES } from '../config/roles.js';
import { getRolePortraitSVG, getRoleIconMini, getCardBackDiamondSVG } from './svgAssets.js';

/** Render a full role card (normal, card-lg, or card-xl). */
export function renderRoleCardHTML(card, sizeClass = '', extraAttrs = '', slamStamp = false) {
  const role = ROLES[card.role];
  const deadClass = !card.alive ? 'card-dead' : '';
  const borderCol = !card.alive ? '#64748b' : (role.id === 'BARON' ? '#60a5fa' : '#f0b949');
  const stampAnim = slamStamp ? 'stamp-slam-anim' : '';

  return `
    <div class="role-card ${sizeClass} ${deadClass}" style="border-color:${borderCol}" ${extraAttrs}>
      ${getRolePortraitSVG(card.role)}
      <div class="role-card-banner">
        ${getRoleIconMini(card.role)}
        <span class="role-card-title">${role.name}</span>
      </div>
      ${!card.alive ? `<div class="terminated-stamp"><div class="terminated-stamp-inner ${stampAnim}">TERMINATED</div></div>` : ''}
    </div>`;
}

/** Render a face-down role card back (reused in human deal, challenge, and termination spotlights). */
export function renderRoleCardBackHTML(sizeClass = '') {
  const isLarge = sizeClass.includes('card-lg');
  const iconW = isLarge ? 38 : 26;
  const iconH = isLarge ? 50 : 34;

  return `
    <div class="role-card ${sizeClass}" style="background:linear-gradient(155deg,#c6286b,#861547);display:flex;align-items:center;justify-content:center;">
      ${getCardBackDiamondSVG(iconW, iconH, 2)}
    </div>`;
}

/** Render a compact 22x32px card for an AI opponent pod. */
export function renderMiniCardHTML(card, showFaceUp = false) {
  if (card.alive && !showFaceUp) {
    return `
      <div class="mini-card" title="Hidden card">
        <div class="mini-card-back">
          ${getCardBackDiamondSVG(10, 14, 2.2)}
        </div>
      </div>`;
  }
  const role = ROLES[card.role];
  return `
    <div class="mini-card ${!card.alive ? 'card-dead' : ''}" data-inspect-role="${card.role}" title="${role.name}">
      ${getRolePortraitSVG(card.role)}
      ${!card.alive ? `<div class="terminated-stamp"><div class="terminated-stamp-inner">DEAD</div></div>` : ''}
    </div>`;
}
