// The hero video may autoplay only on unconstrained desktop
// connections: never for reduced-motion users, Save-Data, slow/mobile
// networks, or narrow (phone-sized) viewports. Everyone else gets the
// lightweight poster image, and the video loads only if they press play.
const SLOW_TYPES = new Set(['slow-2g', '2g', '3g']);
export const NARROW_VIEWPORT = '(max-width: 640px)';

export function shouldAutoplayHeroVideo(env) {
  if (!env || env.reducedMotion || env.saveData || env.narrow) return false;
  return !SLOW_TYPES.has(env.effectiveType);
}

export function heroVideoEnv() {
  const connection = typeof navigator !== 'undefined' ? navigator.connection : null;
  return {
    reducedMotion: window.matchMedia('(prefers-reduced-motion: reduce)').matches,
    saveData: Boolean(connection?.saveData),
    effectiveType: connection?.effectiveType || '',
    narrow: window.matchMedia(NARROW_VIEWPORT).matches
  };
}
