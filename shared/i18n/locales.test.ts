import { describe, expect, it } from 'vitest';
import { LOCALES, findLocale, localeCodes, localePathPattern, splitLocalePath, type Locale } from './locales.ts';

const xx: Locale = { code: 'xx', nativeName: 'Xxish', htmlLang: 'xx-Latn', ogLocale: 'xx_XX', hreflang: 'xx-Latn', status: 'live' };

describe('locales list', () => {
  it('lists the eight launch locales, all draft', () => {
    expect(localeCodes()).toEqual(['zh', 'es', 'id', 'pt', 'fr', 'ja', 'ru', 'de']);
    expect(LOCALES.every((locale) => locale.status === 'draft')).toBe(true);
  });

  it('maps Chinese to zh-Hans and keeps one neutral Portuguese', () => {
    expect(findLocale('zh')).toMatchObject({ htmlLang: 'zh-Hans', hreflang: 'zh-Hans' });
    expect(findLocale('pt')).toMatchObject({ htmlLang: 'pt', hreflang: 'pt' });
    expect(findLocale('es')).toMatchObject({ htmlLang: 'es', hreflang: 'es', ogLocale: 'es_ES' });
  });

  it('has unique codes and complete entries', () => {
    expect(new Set(localeCodes()).size).toBe(LOCALES.length);
    for (const locale of LOCALES) {
      expect(Object.values(locale).every((value) => value !== '')).toBe(true);
    }
  });

  it('finds a locale by code and returns undefined for an unknown one', () => {
    expect(findLocale('xx')).toBeUndefined();
    expect(findLocale('xx', [xx])).toBe(xx);
  });

  it('splits a locale path into its locale and slug', () => {
    expect(splitLocalePath('/es/examples/tech')).toMatchObject({ locale: { code: 'es' }, slug: 'examples/tech' });
    expect(splitLocalePath('/es/')).toMatchObject({ slug: '' });
    expect(splitLocalePath('/es')).toMatchObject({ slug: '' });
    expect(splitLocalePath('/es/about/')).toMatchObject({ slug: 'about' });
  });

  it('does not match English routes or look-alike prefixes', () => {
    expect(splitLocalePath('/')).toBeNull();
    expect(splitLocalePath('/examples')).toBeNull();
    expect(splitLocalePath('/esx/about')).toBeNull();
    expect(splitLocalePath('/xx/about')).toBeNull();
  });

  it('derives everything from the list it is given, and handles an empty list', () => {
    expect(splitLocalePath('/xx/about', [xx])).toMatchObject({ locale: xx, slug: 'about' });
    expect(splitLocalePath('/es/about', [xx])).toBeNull();
    expect(splitLocalePath('/es/about', [])).toBeNull();
    expect(localePathPattern([xx]).source).toContain('xx');
    expect(localePathPattern([{ ...xx, code: 'a.b' }]).test('/axb/x')).toBe(false);
  });
});
