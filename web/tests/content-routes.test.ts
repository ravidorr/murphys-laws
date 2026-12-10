import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

// main.ts is not unit-tested, so this reads it as text: a route whose handler renders a Markdown page through
// `contentViews` needs the chunk loaded first, which only a CONTENT_ROUTES entry arranges.
const source = readFileSync(path.resolve(import.meta.dirname, '../src/main.ts'), 'utf-8');

function routesMapBody(): string {
  const start = source.indexOf('const routesMap = {');
  const end = source.indexOf('Object.entries(routesMap)');
  expect(start).toBeGreaterThan(-1);
  expect(end).toBeGreaterThan(start);
  return source.slice(start, end);
}

function routeHandlersUsingContentViews(): string[] {
  const body = routesMapBody();
  // Top-level handlers start at two spaces of indentation: `name: (` or `'name': (`
  const starts = [...body.matchAll(/^ {2}('?)([\w-]+)\1: /gm)];
  return starts
    .map((match, index) => ({
      name: match[2]!,
      text: body.slice(match.index, starts[index + 1]?.index ?? body.length),
    }))
    .filter(({ text }) => text.includes('contentViews.'))
    .map(({ name }) => name);
}

function contentRoutes(): string[] {
  const match = source.match(/const CONTENT_ROUTES = \[([\s\S]*?)\];/);
  expect(match).not.toBeNull();
  return [...match![1]!.matchAll(/'([^']+)'/g)].map((entry) => entry[1]!);
}

describe('content route preloads in main.ts', () => {
  it('finds the routes that render a Markdown page', () => {
    expect(routeHandlersUsingContentViews().length).toBeGreaterThan(10);
  });

  it('preloads the chunk for every route whose handler uses contentViews', () => {
    expect([...contentRoutes()].sort()).toEqual([...routeHandlersUsingContentViews()].sort());
  });

  it('registers each of them with definePreload', () => {
    expect(source).toContain('CONTENT_ROUTES.forEach((name) => definePreload(name, loadContentViews));');
  });
});
