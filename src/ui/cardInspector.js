/**
 * Card Inspector Modal — displays enlarged role artwork, stats, and role switcher.
 */

import { ROLES, ROLE_ORDER } from '../config/roles.js';
import { sfx } from '../audio/soundEngine.js';
import { getRolePortraitSVG } from './svgAssets.js';
import { renderRoleCardHTML } from './cardTemplates.js';

export function openCardInspector(roleId) {
  sfx.play('click');
  const role = ROLES[roleId] || ROLES.BARON;
  const panel = document.getElementById('card-info-panel');

  panel.innerHTML = `
    <div class="flex justify-center mb-3">
      ${renderRoleCardHTML({ role: role.id, alive: true }, 'card-xl')}
    </div>
    <div class="bg-slate-900/75 rounded-xl p-2.5 text-left text-[11px] space-y-1 border border-slate-700 mb-3">
      <div class="flex justify-between"><span class="text-slate-400 font-bold">Target:</span><span class="text-amber-200 font-extrabold">${role.targetText}</span></div>
      <div class="flex justify-between"><span class="text-slate-400 font-bold">Action:</span><span class="text-emerald-300 font-extrabold">${role.actionName}</span></div>
      <div class="flex justify-between"><span class="text-slate-400 font-bold">Defense:</span><span class="text-sky-300 font-extrabold">${role.blockName}</span></div>
      <p class="text-slate-300 pt-1 leading-relaxed">${role.desc}</p>
    </div>
    <div class="flex items-center justify-center gap-2 mb-3">
      ${ROLE_ORDER.map(rid => `
        <button data-switch-role="${rid}" class="w-10 h-10 rounded-lg border-2 overflow-hidden transition ${rid === role.id ? 'border-amber-300 scale-110 shadow' : 'border-slate-600 opacity-65 hover:opacity-100'}">
          ${getRolePortraitSVG(rid)}
        </button>`).join('')}
    </div>
    <button id="btn-close-card-info" class="react-btn react-pass w-full h-9 text-xs">Close</button>
  `;

  document.getElementById('card-info-overlay').classList.add('active');
  panel.querySelectorAll('[data-switch-role]').forEach(btn => {
    btn.onclick = () => openCardInspector(btn.getAttribute('data-switch-role'));
  });
  document.getElementById('btn-close-card-info').onclick = () => {
    sfx.play('click');
    document.getElementById('card-info-overlay').classList.remove('active');
  };
}
