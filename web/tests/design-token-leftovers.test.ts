import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

interface FileScanLocalThis {
  root?: string;
  content?: string;
}

const root = path.resolve(__dirname, '..');

function readWebFile(relativePath: string): string {
  return fs.readFileSync(path.join(root, relativePath), 'utf8');
}

describe('design-token leftovers', () => {
  it.each([
    ['index.html'],
    ['public/offline.html'],
  ])('loads critical CSS externally in %s', (relativePath) => {
    const localThis: FileScanLocalThis = {};
    localThis.content = readWebFile(relativePath);

    expect(localThis.content).toMatch(/<link rel="stylesheet" href="[^"]+\.css">/);
    expect(localThis.content).not.toContain('<style');
    expect(localThis.content).not.toMatch(/\sstyle\s*=/);
  });

  it('loads the complete site stylesheet synchronously without an inline loader', () => {
    const index = readWebFile('index.html');
    const variables = readWebFile('styles/partials/variables.css');
    const site = readWebFile('styles/site.css');

    expect(index.match(/href="\/styles\/site\.css"/g)).toHaveLength(1);
    expect(index).not.toMatch(/rel="preload"[^>]+as="style"/);
    expect(index).not.toMatch(/media="print"[^>]+onload=/);
    expect(variables).toContain('--btn-primary-bg: #0d5ea1;');
    expect(variables).toContain('--muted-fg: #4b5563;');
    expect(variables).toContain('--dark-primary: #6366f1;');
    expect(site).toContain("@import url('./partials/variables.css');");
    expect(site).toContain("@import url('./partials/base.css');");
  });

  it('defines canonical card variants with compatibility aliases', () => {
    const components = readWebFile('styles/partials/components.css');
    expect(components).toContain('.card--section');
    expect(components).toContain('.section-card');
    expect(components).toContain('.card--content');
    expect(components).toContain('.content-card');
    expect(components).toContain('.card--law-list');
    expect(components).toContain('.law-list-card');
    expect(components).toContain('.card--empty');
    expect(components).toContain('.card-body--flush');
  });

  it('keeps law-list cards visually aligned with section card surfaces', () => {
    const localThis: FileScanLocalThis = {};
    localThis.content = readWebFile('styles/partials/components.css');

    expect(localThis.content).toMatch(/\.card--law-list,\n\.law-list-card\s*\{[^}]*box-shadow:/);
    expect(localThis.content).toMatch(/\.card--law-list,\n\.law-list-card\s*\{[^}]*border:\s*2px solid var\(--border\);/);
  });

  it('keeps law-list row padding on the shared card spacing scale', () => {
    const localThis: FileScanLocalThis = {};
    localThis.content = readWebFile('styles/partials/sections.css');

    expect(localThis.content).toMatch(/\.card--law-list \.law-card-mini,\n\.law-list-card \.law-card-mini\s*\{[^}]*padding:\s*var\(--space-4\) var\(--space-5\);/);
  });

  it('keeps dark autocomplete matches readable on the highlight surface', () => {
    const layout = readWebFile('styles/partials/layout.css');

    expect(layout).toMatch(
      /:root:not\(\[data-theme="light"\]\) \.search-suggestion-highlight\s*\{[^}]*color:\s*var\(--highlight-fg\);/,
    );
    expect(layout).toMatch(
      /:root\[data-theme="dark"\] \.search-suggestion-highlight\s*\{[^}]*color:\s*var\(--highlight-fg\);/,
    );
  });

  it('does not keep stale implementation colors outside variables.css', () => {
    const localThis: FileScanLocalThis = {};
    localThis.root = root;
    const files = [
      'styles/partials/update-notification.css',
      'styles/partials/layout.css',
      'styles/partials/components.css',
      'styles/partials/sections.css',
    ];
    const banned = [
      '#1173d4',
      'rgb(17 115 212',
      '#e91e63',
      '#1f2937',
      '#f9fafb',
    ];

    for (const file of files) {
      localThis.content = readWebFile(file);
      for (const value of banned) {
        expect(localThis.content, `${file} still contains ${value}`).not.toContain(value);
      }
    }
  });

  it('keeps social brand colors in shared CSS variables only', () => {
    const localThis: FileScanLocalThis = {};
    localThis.content = readWebFile('styles/partials/variables.css');

    expect(localThis.content).toContain('--brand-social-x: #000;');
    expect(localThis.content).toContain('--brand-social-facebook: #1877f2;');
    expect(localThis.content).toContain('--brand-social-linkedin: #0a66c2;');
    expect(localThis.content).toContain('--brand-social-reddit: #ff4500;');
    expect(localThis.content).toContain('--brand-social-email: #4b5563;');
    expect(localThis.content).toContain('--brand-social-icon-fg: #fff;');
  });

  it('keeps the offline-ready toast opaque while it slides in, so an audit never measures its text mid-fade', () => {
    const localThis: FileScanLocalThis = {};
    localThis.content = readWebFile('styles/partials/update-notification.css');
    const entrance = /@keyframes pwa-slide-up \{([\s\S]*?)\n\}/.exec(localThis.content);

    expect(entrance).not.toBeNull();
    expect(entrance?.[1]).toContain('transform:');
    expect(entrance?.[1]).not.toContain('opacity');
  });

  it('keeps the dark toast surface for both the system and the manual dark theme', () => {
    const localThis: FileScanLocalThis = {};
    localThis.content = readWebFile('styles/partials/theme.css');

    expect(localThis.content).toContain(':root:not([data-theme="light"]) .pwa-notification {');
    expect(localThis.content).toContain(':root[data-theme="dark"] .pwa-notification {');
    expect(localThis.content).toContain(':root:not([data-theme="light"]) .pwa-notification-btn-secondary:hover {');
    expect(localThis.content).toContain(':root[data-theme="dark"] .pwa-notification-btn-secondary:hover {');
  });

  it('keeps the hidden attribute stronger than any component display rule', () => {
    expect(readWebFile('styles/partials/utilities.css')).toContain('[hidden] { display: none !important; }');
  });

  it('keeps the header brand link at least 44px tall, the target size the design contract sets', () => {
    const localThis: FileScanLocalThis = {};
    localThis.content = readWebFile('styles/partials/layout.css');
    const rule = /\n\.brand \{([^}]*)\}/.exec(localThis.content);

    expect(rule).not.toBeNull();
    expect(rule?.[1]).toContain('min-height: var(--component-control-min-size);');
  });

  it('keeps every footer link at least 44px tall, the target size the design contract sets', () => {
    const localThis: FileScanLocalThis = {};
    localThis.content = readWebFile('styles/partials/layout.css');
    const rule = /footer \.footer-nav a \{([^}]*)\}/.exec(localThis.content);

    expect(rule).not.toBeNull();
    expect(rule?.[1]).toContain('display: inline-flex;');
    expect(rule?.[1]).toContain('min-height: var(--component-control-min-size);');
    expect(readWebFile('styles/partials/variables.css')).toContain('--component-control-min-size: 2.75rem;');
  });
});
