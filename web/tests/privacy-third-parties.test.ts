import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { ALLOWED_QUERY_KEYS } from '../src/utils/novus-agent.ts';
import { CONSENT_STORAGE_KEY } from '../src/utils/consent.ts';
import { getQueryProperties } from '../src/utils/pendo.ts';

const read = (path: string): string => readFileSync(fileURLToPath(new URL(path, import.meta.url)), 'utf8');
const privacy = read('../../shared/content/privacy.md');

/** The paragraph that opens with the given bold lead-in, so a claim must sit in its own service's paragraph. */
function paragraph(leadIn: string): string {
  const start = privacy.indexOf(`**${leadIn}`);
  expect(start, `no paragraph starting **${leadIn}`).toBeGreaterThanOrEqual(0);
  const end = privacy.indexOf('\n\n', start);
  return privacy.slice(start, end);
}

/**
 * The known outside services the site loads, the place in the code that loads each, and what that
 * service's own paragraph on the privacy page must say. It is a maintained list: add a service here
 * when the site starts loading one.
 */
const SERVICES = [
  { file: '../src/utils/third-party.ts', loads: 'googletagmanager.com', lead: 'Google Analytics (Google)', named: ['Google Analytics 4', '"_ga"', 'tools.google.com/dlpage/gaoptout'] },
  { file: '../src/utils/ads.ts', loads: 'pagead2.googlesyndication.com', lead: 'Google AdSense (advertising cookies)', named: ['Google AdSense', '"__gads"', 'adssettings.google.com'] },
  { file: '../src/utils/novus-agent.ts', loads: 'cdn.pendo.io', lead: 'Pendo / Novus by Pendo analytics', named: ['visitor ID', 'local storage'] },
  { file: '../src/main.ts', loads: '@sentry/browser', lead: 'Sentry (error and performance reporting)', named: ['error message', 'timing'] },
  { file: '../src/utils/books.ts', loads: 'covers.openlibrary.org', lead: 'Open Library', named: ['covers.openlibrary.org', 'IP address', 'Amazon'] },
  { file: '../src/components/templates/footer.html', loads: 'mirrors.creativecommons.org', lead: 'Creative Commons', named: ['mirrors.creativecommons.org'] },
];

describe('privacy page names every known third-party service the site loads', () => {
  it.each(SERVICES)('$loads is loaded by $file and described in its own paragraph', ({ file, loads, lead, named }) => {
    expect(read(file)).toContain(loads);
    const text = lead === 'Creative Commons' ? privacy.slice(privacy.indexOf('**Creative Commons')) : paragraph(lead);
    for (const phrase of named) {
      expect(text).toContain(phrase);
    }
  });

  it('keeps the Google Analytics cookie name in step with the measurement ID in the code', () => {
    const id = /googletagmanager\.com\/gtag\/js\?id=G-([A-Z0-9]+)/.exec(read('../src/utils/third-party.ts'))?.[1];
    expect(id).toBeTruthy();
    expect(paragraph('Google Analytics (Google)')).toContain(`_ga_${id}`);
  });

  it('keeps the Pendo claims true: search words stay out of recorded URLs and events', () => {
    expect(ALLOWED_QUERY_KEYS).not.toContain('q');
    expect(getQueryProperties('murphy law')).toEqual({ query_length: 10, query_token_count: 2 });
  });

  it('says every tracking service loads only after the visitor allows it, and where the choice is kept', () => {
    expect(paragraph('Google Analytics (Google)')).toContain('Loaded only if you allow analytics and diagnostics.');
    expect(paragraph('Pendo / Novus by Pendo analytics')).toContain('Loaded only if you allow analytics and diagnostics.');
    expect(paragraph('Sentry (error and performance reporting)')).toContain('Loaded only if you allow analytics and diagnostics.');
    expect(paragraph('Google AdSense (advertising cookies)')).toContain('Loaded only if you allow advertising.');
    const choice = paragraph('Your choice comes first');
    expect(choice).toContain(`"${CONSENT_STORAGE_KEY}"`);
    expect(choice).toContain('Privacy choices');
    expect(choice).toContain('every visitor');
  });

  it('claims no legal compliance and gives the opt-out and contact details', () => {
    expect(privacy).not.toMatch(/GDPR|CCPA/);
    expect(privacy).toContain('contact@murphys-laws.com');
    expect(privacy).toContain('Do Not Track');
  });
});
