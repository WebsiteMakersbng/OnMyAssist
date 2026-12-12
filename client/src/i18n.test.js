import { describe, expect, it } from 'vitest';
import { DICTS, LOCALES } from './i18n.js';

// AUD-061: every dictionary key must resolve in all three locales.
describe('i18n dictionaries', () => {
  const enKeys = Object.keys(DICTS.en);

  it('has keys in en', () => {
    expect(enKeys.length).toBeGreaterThan(0);
  });

  it('gives every en key a non-empty te and hi value', () => {
    for (const key of enKeys) {
      expect(DICTS.te[key], `te missing: ${key}`).toBeTruthy();
      expect(DICTS.hi[key], `hi missing: ${key}`).toBeTruthy();
      expect(String(DICTS.te[key]).trim(), `te empty: ${key}`).not.toBe('');
      expect(String(DICTS.hi[key]).trim(), `hi empty: ${key}`).not.toBe('');
    }
  });

  it('has no te or hi key that en lacks', () => {
    for (const locale of LOCALES.map((entry) => entry.id).filter((id) => id !== 'en')) {
      for (const key of Object.keys(DICTS[locale])) {
        expect(enKeys, `${locale} has extra key: ${key}`).toContain(key);
      }
    }
  });
});
