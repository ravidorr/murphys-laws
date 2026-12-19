// @vitest-environment node
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import stylelint from 'stylelint';
import { describe, expect, it } from 'vitest';

// The old-engine regression check (issue #203): the web stylelint config fails CSS that a conservative old-engine
// target (Chrome 80, the newest version signal for the e-ink Kindle in web/DESIGN.md) does not support. These tests
// lint snippets with the real config, so the rule keeps running and keeps catching flex `gap`.
const configFile = resolve(__dirname, '..', '.stylelintrc.json');
const RULE = 'plugin/no-unsupported-browser-features';

const lint = async (code: string) => {
  const { results } = await stylelint.lint({ code, codeFilename: resolve(__dirname, '..', 'styles', 'snippet.css'), configFile });
  return results[0]?.warnings ?? [];
};

describe('old-engine CSS check', () => {
  it('pins the target and the features it ignores, so neither widens silently', () => {
    const config = JSON.parse(readFileSync(configFile, 'utf8')) as { rules: Record<string, [boolean, Record<string, unknown>]> };
    const options = config.rules[RULE]?.[1];
    expect(options?.browsers).toEqual(['chrome 80']);
    expect(options?.ignorePartialSupport).toBe(false);
    // Each entry is a deliberate acceptance documented in web/DESIGN.md ("Old-engine regression check").
    expect(options?.ignore).toEqual([
      'prefers-color-scheme', 'prefers-reduced-motion', 'css-focus-visible', 'css-appearance', 'css-masks', 'css-clip-path',
      'css-sticky', 'css-hyphens', 'css-container-query-units', 'multicolumn', 'css-overflow', 'text-decoration',
      'css-not-sel-list', 'css-media-range-syntax', 'css-logical-props',
    ]);
  });

  it('fails flex gap inside a media query and on inline-flex with row-gap', async () => {
    const warnings = await lint('@media (width <= 600px) {\n  .row {\n    display: inline-flex;\n    row-gap: 1rem;\n  }\n}\n');
    expect(warnings[0]?.text).toContain('flexbox-gap');
  });

  it('fails flex gap, which the Kindle browser ignores', async () => {
    const warnings = await lint('.row {\n  display: flex;\n  gap: 1rem;\n}\n');
    expect(warnings.map((w) => w.rule)).toEqual([RULE]);
    expect(warnings[0]?.text).toContain('flexbox-gap');
    expect(warnings[0]?.severity).toBe('error');
  });

  it('fails :has(), which an old engine drops with its whole rule', async () => {
    const warnings = await lint('.a:has(> .b) {\n  color: red;\n}\n');
    expect(warnings[0]?.text).toContain('css-has');
  });

  it('accepts a flex row spaced with a margin', async () => {
    expect(await lint('.row {\n  display: flex;\n}\n\n.row > * + * {\n  margin-left: 1rem;\n}\n')).toEqual([]);
  });

  it('accepts grid gap, which Chrome 80 supports', async () => {
    expect(await lint('.grid {\n  display: grid;\n  gap: 1rem;\n}\n')).toEqual([]);
  });

  it('accepts a flex gap that is disabled by name with a reason', async () => {
    const css = `/* stylelint-disable-next-line ${RULE} -- flexbox-gap: margin set below */\n.row {\n  display: flex;\n  gap: 1rem;\n}\n`;
    expect(await lint(css)).toEqual([]);
  });
});
