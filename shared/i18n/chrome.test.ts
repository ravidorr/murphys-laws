import { describe, expect, it } from 'vitest';
import { createTranslator, formatChromeJson, interpolate, placeholdersOf } from './chrome.ts';

const english = { 'nav.home': 'Home', 'footer.version': 'Version: {version}', 'nav.browse': 'Browse' };

describe('createTranslator', () => {
  it('reads English when there are no overrides', () => {
    expect(createTranslator(english)('nav.home')).toBe('Home');
    expect(createTranslator(english, null)('nav.home')).toBe('Home');
  });

  it('prefers a locale string and falls back to English key by key', () => {
    const t = createTranslator(english, { 'nav.home': 'Inicio' });
    expect(t('nav.home')).toBe('Inicio');
    expect(t('nav.browse')).toBe('Browse');
  });

  it('never renders a blank: an empty override falls back, an unknown key shows its name', () => {
    const t = createTranslator(english, { 'nav.home': '' });
    expect(t('nav.home')).toBe('Home');
    expect(t('nav.nowhere')).toBe('nav.nowhere');
  });

  it('does not read names on Object.prototype as strings', () => {
    const t = createTranslator(english, {});
    expect(t('constructor')).toBe('constructor');
    expect(t('__proto__')).toBe('__proto__');
    expect(createTranslator(english, { toString: 'x' })('toString')).toBe('x');
  });

  it('fills placeholders in both the locale string and the English fallback', () => {
    const t = createTranslator(english, { 'footer.version': 'Versión: {version}' });
    expect(t('footer.version', { version: '1.2' })).toBe('Versión: 1.2');
    expect(createTranslator(english)('footer.version', { version: 3 })).toBe('Version: 3');
  });
});

describe('interpolate', () => {
  it('leaves a placeholder without a value as written', () => {
    expect(interpolate('A {x} {y}', { x: 'one' })).toBe('A one {y}');
    expect(interpolate('A {x}')).toBe('A {x}');
  });

  it('does not read inherited properties', () => {
    expect(interpolate('{toString}', {})).toBe('{toString}');
  });
});

describe('formatChromeJson and placeholdersOf', () => {
  it('writes two-space JSON with a final newline', () => {
    expect(formatChromeJson({ a: 'b' })).toBe('{\n  "a": "b"\n}\n');
  });

  it('lists the placeholders sorted', () => {
    expect(placeholdersOf('{b} and {a}')).toEqual(['{a}', '{b}']);
    expect(placeholdersOf('none')).toEqual([]);
  });
});
