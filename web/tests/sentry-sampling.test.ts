import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

// telemetry.ts holds the Sentry options. Its Sentry rate is
// checked in the source text, like error-boundary-security.test.ts does for the banner code. The rate is 10%,
// the same as the backend's initSentry.
const mainSource = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'utils', 'telemetry.ts'), 'utf8');

describe('web Sentry performance sampling', () => {
  it('samples 10% of transactions, like the backend', () => {
    expect(mainSource).toMatch(/^\s*tracesSampleRate:\s*0\.1,\s*$/m);
  });
});
