import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { loadNovusAgent, startNovusAgent } from '../src/utils/novus-agent.ts';
import { forgetConsent, grantConsent } from './helpers/consent.ts';
import { wasLoaded } from '../src/utils/consent.ts';

const root = path.resolve(__dirname, '..');

function fakeWindow(hostname: string): Window {
  return { location: { hostname } } as unknown as Window;
}

function fakeDocument() {
  const appendChild = vi.fn();
  const script: { async?: boolean; src?: string } = {};
  const doc = { createElement: vi.fn(() => script), head: { appendChild } } as unknown as Document;
  return { doc, appendChild, script };
}

describe('Novus agent loader', () => {
  beforeEach(() => {
    vi.stubEnv('VITE_NOVUS_API_KEY', 'test-agent-key');
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    forgetConsent();
    delete (window as { pendo?: unknown }).pendo;
  });

  it('keeps the agent out of index.html, so nothing loads from the HTML before consent', () => {
    const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
    expect(html).not.toContain('pendo.io');
    expect(html).not.toContain('googletagmanager');
    expect(html).not.toContain('googlesyndication');
    expect(html).not.toContain('google-analytics');
  });

  it('loads the agent and stubs window.pendo on the canonical production host', () => {
    const win = fakeWindow('murphys-laws.com');
    const { doc, appendChild, script } = fakeDocument();

    expect(loadNovusAgent(win, doc)).toBe(true);

    expect(appendChild).toHaveBeenCalledTimes(1);
    expect(script.src).toBe('https://cdn.pendo.io/agent/static/test-agent-key/pendo.js');
    expect(script.async).toBe(true);
    expect(win.pendo).toBeDefined();
  });

  it('queues every method declared on the Pendo agent type, with initialize first', () => {
    const win = fakeWindow('murphys-laws.com');
    loadNovusAgent(win, fakeDocument().doc);
    const agentType = fs.readFileSync(path.join(root, 'src', 'types', 'global.d.ts'), 'utf8');
    const pendo = win.pendo as unknown as Record<string, ((...args: unknown[]) => void) | undefined> & { _q: unknown[][] };

    ['initialize', 'identify', 'updateOptions', 'pageLoad', 'track', 'trackAgent', 'clearSession'].forEach((method) => {
      expect(agentType).toMatch(new RegExp(`\\b${method}\\??:`));
      expect(typeof pendo[method]).toBe('function');
    });
    pendo.track!('a');
    pendo.initialize!({});
    expect(pendo._q.map((entry) => entry[0])).toEqual(['initialize', 'track']);
  });

  it('does not load the agent, or stub window.pendo, in a build without the agent key', () => {
    vi.stubEnv('VITE_NOVUS_API_KEY', '');
    const win = fakeWindow('murphys-laws.com');
    const { doc, appendChild } = fakeDocument();

    expect(loadNovusAgent(win, doc)).toBe(false);
    expect(appendChild).not.toHaveBeenCalled();
    expect(win.pendo).toBeUndefined();
  });

  it('keeps the agent key out of the source', () => {
    expect(fs.readFileSync(path.join(root, 'src', 'utils', 'novus-agent.ts'), 'utf8')).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}['"`]/);
    expect(fs.readFileSync(path.join(root, '..', '.github', 'workflows', 'deploy.yml'), 'utf8')).toContain("VITE_NOVUS_API_KEY: ${{ secrets['NOVUS_API_KEY'] }}");
  });

  it('does not add the script twice', () => {
    const win = fakeWindow('murphys-laws.com');
    const { doc, appendChild } = fakeDocument();
    expect(loadNovusAgent(win, doc)).toBe(true);
    expect(loadNovusAgent(win, doc)).toBe(false);
    expect(appendChild).toHaveBeenCalledTimes(1);
  });

  it('keeps an existing window.pendo object, adding only what is missing', () => {
    const win = fakeWindow('murphys-laws.com');
    const existing = vi.fn();
    (win as unknown as { pendo: unknown }).pendo = { track: existing };
    loadNovusAgent(win, fakeDocument().doc);
    expect((win.pendo as unknown as { track: unknown }).track).toBe(existing);
  });

  it.each([
    ['localhost'],
    ['127.0.0.1'],
    ['preview-123.murphys-laws.pages.dev'],
    ['www.murphys-laws.com'],
    ['murphys-laws.com.evil.example'],
  ])('does not inject the loader or stub window.pendo on %s', (hostname) => {
    const win = fakeWindow(hostname);
    const { doc, appendChild } = fakeDocument();

    expect(loadNovusAgent(win, doc)).toBe(false);
    expect(appendChild).not.toHaveBeenCalled();
    expect(win.pendo).toBeUndefined();
  });

  describe('startNovusAgent', () => {
    beforeEach(() => forgetConsent());

    it('does nothing and loads nothing when the visitor has not chosen', () => {
      expect(startNovusAgent()).toBe(false);
      expect(window.pendo).toBeUndefined();
      expect(wasLoaded('analytics')).toBe(false);
    });

    it('does nothing when the visitor has allowed advertising but not analytics', () => {
      grantConsent({ analytics: false, advertising: true });
      expect(startNovusAgent()).toBe(false);
      expect(window.pendo).toBeUndefined();
    });

    it('loads and initializes the agent on the canonical host once analytics is allowed', () => {
      grantConsent({ analytics: true, advertising: false });
      const win = fakeWindow('murphys-laws.com');
      const { doc, appendChild } = fakeDocument();

      expect(startNovusAgent({ isProd: true, mode: 'production', hostname: 'murphys-laws.com' }, win, doc)).toBe(true);

      expect(appendChild).toHaveBeenCalledTimes(1);
      const queue = (win.pendo as unknown as { _q: unknown[][] })._q;
      expect(queue[0]?.[0]).toBe('initialize');
      expect(wasLoaded('analytics')).toBe(true);
    });

    it('does nothing off the canonical host even with consent', () => {
      grantConsent();
      expect(startNovusAgent()).toBe(false);
      expect(window.pendo).toBeUndefined();
      expect(document.querySelector('script[src*="pendo.io"]')).toBeNull();
    });
  });
});
