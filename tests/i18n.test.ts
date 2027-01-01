import { describe, expect, it } from 'vitest';
import { en } from '../src/i18n/en';
import { ar } from '../src/i18n/ar';

const placeholders = (s: string) => (s.match(/\{[a-zA-Z0-9_]+\}/g) || []).sort();

describe('i18n dictionaries', () => {
  it('have the exact same keys', () => {
    expect(Object.keys(ar).sort()).toEqual(Object.keys(en).sort());
  });

  it('define a non-empty translation for every key', () => {
    for (const key of Object.keys(en) as (keyof typeof en)[]) {
      expect(String(en[key]).trim().length, `en.${key}`).toBeGreaterThan(0);
      expect(String(ar[key]).trim().length, `ar.${key}`).toBeGreaterThan(0);
    }
  });

  it('keep every {placeholder} in Arabic translations', () => {
    for (const key of Object.keys(en) as (keyof typeof en)[]) {
      expect(placeholders(ar[key]), `ar.${key}`).toEqual(placeholders(en[key]));
    }
  });

  it('translate the core interface strings', () => {
    expect(en.newNotebook).toBeTruthy();
    expect(ar.newNotebook).toBeTruthy();
    expect(ar.newNotebook).not.toBe(en.newNotebook);
    expect(en.libraryTitle.toLowerCase()).not.toBe(ar.libraryTitle.toLowerCase());
  });
});
