import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { ORIGIN_STATUS_LABELS } from '../src/utils/law-enrichment.ts';

const STYLES = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'styles', 'partials');
const sections = readFileSync(resolve(STYLES, 'sections.css'), 'utf8');
const theme = readFileSync(resolve(STYLES, 'theme.css'), 'utf8');

// The badge class comes from the status name in the renderer, so a status without a rule would render unstyled.
describe('origin status badge styles', () => {
  for (const status of Object.keys(ORIGIN_STATUS_LABELS)) {
    it(`styles "${status}" in light mode and in both dark mode blocks`, () => {
      expect(sections).toContain(`.origin-status--${status} {`);
      expect(theme.split(`.origin-status--${status} {`).length - 1).toBe(2);
      expect(theme).toContain(`:root:not([data-theme="light"]) .origin-status--${status} {`);
      expect(theme).toContain(`:root[data-theme="dark"] .origin-status--${status} {`);
    });
  }
});
