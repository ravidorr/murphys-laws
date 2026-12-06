import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { marked } from 'marked';
import { describe, it, expect } from 'vitest';

// CommonMark only closes `**` after punctuation when a space or more punctuation follows it. Chinese and
// Japanese have no spaces, so "**Label：**text" shows its asterisks on the page. Keep the punctuation outside
// the bold ("**Label**：text") and check every translated page the way the site renders it.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../shared/content-i18n');
const pages = fs.readdirSync(root, { withFileTypes: true })
  .filter(entry => entry.isDirectory())
  .flatMap(dir => fs.readdirSync(path.join(root, dir.name))
    .filter(file => file.endsWith('.md'))
    .map(file => `${dir.name}/${file}`));

describe('translated pages', () => {
  it('finds the translated pages', () => {
    expect(pages.length).toBeGreaterThan(50);
  });

  it.each(pages)('%s shows no literal bold markers', (page) => {
    const html = marked.parse(fs.readFileSync(path.join(root, page), 'utf8'), { async: false });
    // Tags and code are not prose: a `**` inside <code> is meant to be there
    const container = document.createElement('div');
    container.innerHTML = html;
    container.querySelectorAll('pre, code').forEach(node => node.remove());
    expect(container.textContent).not.toContain('**');
  });
});
