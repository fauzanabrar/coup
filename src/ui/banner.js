/**
 * Stationary top-center action info banner helpers.
 */

export function setActionBanner({ icon = '🃏', main = '', sub = '', tone = 'neutral', visible = true }) {
  const banner = document.getElementById('action-info-banner');
  if (!banner) return;
  document.getElementById('banner-icon').textContent = icon;
  document.getElementById('banner-main').textContent = main;
  document.getElementById('banner-sub').textContent = sub;
  banner.className = `tone-${tone}${visible ? ' visible' : ''}`;
}

export function hideActionBanner() {
  const banner = document.getElementById('action-info-banner');
  if (banner) banner.classList.remove('visible');
}
