import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { load } from 'js-yaml';
import { describe, expect, it } from 'vitest';

const here = dirname(fileURLToPath(import.meta.url));

interface Step {
  name?: string;
  uses?: string;
  if?: string;
  'continue-on-error'?: boolean;
  with?: { script?: string };
}

const steps = (load(readFileSync(join(here, '..', '..', '.github', 'workflows', 'deploy.yml'), 'utf8')) as { jobs: { deploy: { steps: Step[] } } }).jobs.deploy.steps;
const index = (name: string) => steps.findIndex((step) => step.name === name);

describe('deploy staging mirrors the prerendered pages of the build', () => {
  const clearName = 'Clear stale prerendered pages from staging';
  const clear = steps[index(clearName)];

  it('clears staging in an ssh step that cannot be skipped or ignored', () => {
    expect(clear).toBeDefined();
    expect(clear?.uses).toMatch(/^appleboy\/ssh-action@/);
    expect(clear?.if).toBeUndefined();
    expect(clear?.['continue-on-error']).toBeUndefined();
    expect(clear?.with?.script).toMatch(/^\s*set -e$/m);
  });

  it('runs before the upload, which runs before the deploy step that rsyncs staging into the web root', () => {
    expect(index(clearName)).toBeGreaterThan(-1);
    expect(index(clearName)).toBeLessThan(index('Upload build artifacts'));
    expect(index('Upload build artifacts')).toBeLessThan(index('Deploy and restart services'));
  });

  it('empties staging web/dist except assets/, inside the staging copy only', () => {
    const script = clear?.with?.script ?? '';
    const staging = script.indexOf('STAGING_DIR="$HOME/deploy/murphys-laws"');
    expect(staging).toBeGreaterThan(-1);
    const deletions = [...script.matchAll(/^\s*(?:sudo )?(find|rm)\b(.*)$/gm)];
    expect(deletions).toHaveLength(1);
    expect(deletions[0]?.index).toBeGreaterThan(staging);
    expect(deletions[0]?.[0].trim()).toBe(
      'find "$STAGING_DIR/web/dist" -mindepth 1 -maxdepth 1 ! -name assets -exec rm -rf {} +',
    );
    expect(script).not.toMatch(/\b(rsync|mv)\b/);
  });
});
