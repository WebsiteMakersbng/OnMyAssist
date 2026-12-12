import { describe, expect, it } from 'vitest';
import { shouldAutoplayHeroVideo } from './heroVideo.js';

const DESKTOP = { reducedMotion: false, saveData: false, effectiveType: '4g', narrow: false };

describe('shouldAutoplayHeroVideo', () => {
  it('allows the video on an unconstrained desktop connection', () => {
    expect(shouldAutoplayHeroVideo(DESKTOP)).toBe(true);
    expect(shouldAutoplayHeroVideo({ ...DESKTOP, effectiveType: '' })).toBe(true);
  });

  it('keeps the poster for reduced-motion users', () => {
    expect(shouldAutoplayHeroVideo({ ...DESKTOP, reducedMotion: true })).toBe(false);
  });

  it('keeps the poster under Save-Data and slow networks', () => {
    expect(shouldAutoplayHeroVideo({ ...DESKTOP, saveData: true })).toBe(false);
    for (const effectiveType of ['slow-2g', '2g', '3g']) {
      expect(shouldAutoplayHeroVideo({ ...DESKTOP, effectiveType })).toBe(false);
    }
  });

  it('keeps the poster on narrow (phone-sized) viewports', () => {
    expect(shouldAutoplayHeroVideo({ ...DESKTOP, narrow: true })).toBe(false);
  });

  it('fails closed without environment info', () => {
    expect(shouldAutoplayHeroVideo(null)).toBe(false);
    expect(shouldAutoplayHeroVideo(undefined)).toBe(false);
  });
});
