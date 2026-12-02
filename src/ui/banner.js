/**
 * Stationary top-center action & phase banner helpers.
 */

export function setActionBanner({ icon = '🃏', phase = '', main = '', sub = '', tone = 'neutral', visible = true }) {
  const banner = document.getElementById('action-info-banner');
  if (!banner) return;
  document.getElementById('banner-icon').textContent = icon;
  const phaseEl = document.getElementById('banner-phase');
  if (phaseEl) {
    phaseEl.textContent = phase || 'STATUS';
    phaseEl.style.display = phase ? 'inline-flex' : 'none';
  }
  document.getElementById('banner-main').textContent = main;
  const subEl = document.getElementById('banner-sub');
  if (subEl) {
    subEl.textContent = sub;
    subEl.style.display = sub ? '' : 'none';
  }
  banner.className = `tone-${tone}${visible ? ' visible' : ''}`;
}

export function hideActionBanner() {
  const banner = document.getElementById('action-info-banner');
  if (banner) banner.classList.remove('visible');
}
