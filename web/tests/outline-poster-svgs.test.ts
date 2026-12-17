import { describe, it, expect, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { FONT_FILE, cutIllustration, loadFont, outlineSvg, writeOutlinedSvgs, type Illustration } from '../scripts/outline-poster-svgs.ts';

// These tests render 7200 x 10800 px posters with sharp; a slow CI runner under coverage needs more than the 5 s default
vi.setConfig({ testTimeout: 60_000 });

const postersDirectory = path.resolve(path.dirname(FONT_FILE), '..', '..');
const font = loadFont();

function poster(body: string, grid = 'viewBox="0 0 2400 3600" width="2400" height="3600"'): string {
  return `<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg" ${grid}>\n<title>T</title>\n<style>@font-face{font-family:"Work Sans";src:local("Work Sans")}</style>\n${body}\n</svg>\n`;
}

const line = (weight: number, spacing: string, text = 'Smile.'): string =>
  `<text id="law" font-family="Work Sans, Helvetica, sans-serif" font-weight="${weight}" font-size="248"${spacing} fill="#030213"><tspan x="220" y="1430">${text}</tspan></text>`;

/** The numbers of a path's data, in pairs: [x, y]. */
function points(svg: string): Array<[number, number]> {
  const data = /<path[^>]* d="([^"]*)"/.exec(svg)?.[1] ?? '';
  const numbers = (data.match(/-?\d+(?:\.\d+)?/g) ?? []).map(Number);
  const pairs: Array<[number, number]> = [];
  for (let i = 0; i + 1 < numbers.length; i += 2) pairs.push([numbers[i] as number, numbers[i + 1] as number]);
  return pairs;
}

describe('outlining a poster SVG', () => {
  it('replaces every text with a path of the same id and colour, and removes the font and the font-family', () => {
    const svg = outlineSvg(poster(`${line(800, ' letter-spacing="-5"')}\n<text font-weight="600" font-size="100" fill="#4338CA"><tspan x="10" y="200">Tom&apos;s &amp; Co</tspan><tspan x="10" y="300">two</tspan></text>`), font);
    expect(svg).not.toMatch(/<text|<tspan|font-family|@font-face|<style/);
    expect(svg).toContain('<path id="law" fill="#030213" d="M');
    expect(svg).toContain('<path fill="#4338CA" d="M');
    expect(svg).toContain('width="24in" height="36in"');
    expect(svg).toContain('viewBox="0 0 2400 3600"');
  });

  it('draws the glyphs on the baseline, from the x of the line, at the font size', () => {
    const [first] = [...outlineSvg(poster(line(800, ' letter-spacing="-5"')), font).matchAll(/ d="([^"]*)"/g)];
    expect(first).toBeDefined();
    const all = points(outlineSvg(poster(line(800, ' letter-spacing="-5"')), font));
    const xs = all.map(([x]) => x);
    const ys = all.map(([, y]) => y);
    expect(Math.min(...xs)).toBeGreaterThan(215);
    expect(Math.max(...xs)).toBeLessThan(220 + 6 * 248 * 0.7);
    // Capital S: about 0.7 em tall above the baseline (y grows downwards), and nothing far below it
    expect(Math.min(...ys)).toBeGreaterThan(1430 - 248 * 0.8);
    expect(Math.min(...ys)).toBeLessThan(1430 - 248 * 0.6);
    expect(Math.max(...ys)).toBeLessThan(1430 + 248 * 0.1);
  });

  it('follows the weight, the letter-spacing and the text', () => {
    const heavy = outlineSvg(poster(line(800, '')), font);
    expect(outlineSvg(poster(line(400, '')), font)).not.toBe(heavy);
    expect(outlineSvg(poster(line(800, ' letter-spacing="-5"')), font)).not.toBe(heavy);
    expect(outlineSvg(poster(line(800, '', 'Smile!')), font)).not.toBe(heavy);
    expect(outlineSvg(poster(line(800, '')), font)).toBe(heavy);
  });

  it('draws curves and closes each shape', () => {
    const data = / d="([^"]*)"/.exec(outlineSvg(poster(line(800, '', 'a&amp;Q')), font))?.[1] ?? '';
    expect(data).toMatch(/Z/);
    expect(data).toMatch(/[QC]/);
    expect(data).toMatch(/L/);
  });

  it('replaces the illustration with the cut-out and sets the size on the grid', () => {
    const illustration: Illustration = { x: 748, y: 2250.456, width: 904, height: 891.333, href: 'data:image/png;base64,AAAA' };
    const group = '<g id="illustration" transform="translate(400 2250)">\n<text x="800" y="780" text-anchor="middle" font-family="Apple Color Emoji" font-size="900">X</text>\n</g>';
    const svg = outlineSvg(poster(`${line(800, '')}\n${group}`), font, illustration);
    expect(svg).toContain('<image id="illustration" x="748" y="2250.46" width="904" height="891.33" href="data:image/png;base64,AAAA"/>');
    expect(svg).not.toContain('<g id="illustration"');
    expect(() => outlineSvg(poster(`${line(800, '')}\n${group}`), font)).toThrow('no cut-out');
  });

  it('keeps an illustration drawn as vector artwork and needs no cut-out for it', async () => {
    const group = '<g id="illustration" transform="translate(400 2250)">\n<svg id="emoji" x="310" y="-46" width="980" height="980" viewBox="0 0 128 128"><g><path d="M0,0L128,128"/></g></svg>\n</g>';
    const source = poster(`${line(800, '')}\n${group}`);
    const svg = outlineSvg(source, font);
    expect(svg).toContain(group);
    expect(svg).not.toContain('<image');
    expect(await cutIllustration(source, '/nowhere.png', font)).toBeUndefined();
  });

  it('rejects what it cannot draw the same way', () => {
    expect(() => outlineSvg(poster('<text text-anchor="middle" font-weight="800" font-size="9" fill="#000"><tspan x="1" y="2">a</tspan></text>'), font)).toThrow('text-anchor');
    expect(() => outlineSvg(poster('<text font-size="9" fill="#000"><tspan x="1" y="2">a</tspan></text>'), font)).toThrow('numeric font-weight');
    expect(() => outlineSvg(poster('<text font-weight="800" font-size="9"><tspan x="1" y="2">a</tspan></text>'), font)).toThrow('without a fill');
    expect(() => outlineSvg(poster('<text font-weight="800" font-size="9" fill="#000">a</text>'), font)).toThrow('without a tspan');
    expect(() => outlineSvg(poster('<text font-weight="800" font-size="9" fill="#000"><tspan y="2">a</tspan></text>'), font)).toThrow('numeric x');
    expect(() => outlineSvg(poster(line(800, ''), 'viewBox="0 0 100 100" width="100" height="100"'), font)).toThrow('2400 x 3600');
    expect(() => outlineSvg(poster('<text font-weight="800" font-size="9" fill="#000"><tspan x="1" y="2">a</tspan>'), font)).toThrow('text is left');
  });

  it('draws the same as the PNG it came with', async () => {
    // One poster of each kind, and one whose picture reaches above its group: any wrong weight, spacing, baseline or clipped
    // picture shows up as a difference from the print PNG
    for (const slug of ['laws-print', 'bus-laws-collection-print', 'war-laws-print', 'teaching-laws-print']) {
      const svg = fs.readFileSync(path.join(postersDirectory, 'svg-outlined', `${slug}.svg`));
      const flat = (input: Buffer | string, density?: number) => sharp(input, density ? { density } : undefined).resize({ width: 1200, height: 1800, fit: 'fill' }).flatten({ background: '#ffffff' }).greyscale().raw().toBuffer();
      const [outlined, print] = await Promise.all([flat(svg, 50), flat(path.join(postersDirectory, 'png', `${slug}.png`))]);
      let total = 0;
      let far = 0;
      for (let i = 0; i < outlined.length; i += 1) {
        const difference = Math.abs((outlined[i] as number) - (print[i] as number));
        total += difference;
        if (difference > 100) far += 1;
      }
      expect(total / outlined.length, slug).toBeLessThan(2);
      // Fewer than 0.3% of the pixels are far from the PNG: a 20 px strip of a picture is more than that
      expect(far / outlined.length, slug).toBeLessThan(0.003);
    }
  });
});

describe('cutting the illustration out of the PNG', () => {
  // The law's last line sits inside the search area (its baseline is 2225); the group starts at 2250
  const law = '<text id="law" font-weight="800" font-size="248" fill="#030213"><tspan x="220" y="2225">Gym</tspan></text>';
  const group = '<g id="illustration" transform="translate(400 2250)"><text>x</text></g>';
  const source = poster(`${law}\n${group}`);

  /** The print PNG of the poster: its text drawn from the outlines at the PNG's size, and a red picture on top. */
  async function png(scale: number, art: { left: number; top: number; width: number; height: number }): Promise<string> {
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'cut-')), 'a-print.png');
    const nothing = await sharp({ create: { width: 1, height: 1, channels: 4, background: { r: 255, g: 255, b: 255, alpha: 0 } } }).png().toBuffer();
    const text = outlineSvg(source, font, { x: 0, y: 0, width: 1, height: 1, href: `data:image/png;base64,${nothing.toString('base64')}` });
    const page = await sharp(Buffer.from(text), { density: Math.round(Math.sqrt(7200 * scale)) }).resize({ width: 2400 * scale }).flatten({ background: '#ffffff' }).png().toBuffer();
    const picture = await sharp({ create: { width: art.width * scale, height: art.height * scale, channels: 3, background: '#ff0000' } }).png().toBuffer();
    await sharp(page).composite([{ input: picture, left: art.left * scale, top: art.top * scale }]).png().toFile(file);
    return file;
  }

  it('finds the box of the picture, at any PNG resolution, and ignores the law above it', async () => {
    for (const scale of [1, 3]) {
      const file = await png(scale, { left: 900, top: 2400, width: 300, height: 200 });
      try {
        const illustration = (await cutIllustration(source, file, font)) as Illustration;
        // 6 PNG pixels of padding on each side
        expect(illustration.x).toBeCloseTo(900 - 6 / scale, 5);
        expect(illustration.y).toBeCloseTo(2400 - 6 / scale, 5);
        expect(illustration.width).toBeCloseTo(300 + 12 / scale, 5);
        expect(illustration.height).toBeCloseTo(200 + 12 / scale, 5);
        expect(illustration.href.startsWith('data:image/png;base64,')).toBe(true);
        const cut = await sharp(Buffer.from(illustration.href.split(',')[1] as string, 'base64')).metadata();
        expect([cut.width, cut.height]).toEqual([300 * scale + 12, 200 * scale + 12]);
      } finally {
        fs.rmSync(path.dirname(file), { recursive: true, force: true });
      }
    }
  });

  it('keeps a picture that reaches above the group, where the law text also is', async () => {
    const file = await png(3, { left: 900, top: 2230, width: 300, height: 300 });
    try {
      const illustration = (await cutIllustration(source, file, font)) as Illustration;
      expect(illustration.y).toBeCloseTo(2230 - 2, 5);
      expect(illustration.x).toBeCloseTo(900 - 2, 5);
    } finally {
      fs.rmSync(path.dirname(file), { recursive: true, force: true });
    }
  });

  it('stops at the edge of the search area when the picture touches it', async () => {
    const file = await png(1, { left: 140, top: 3450, width: 10, height: 10 });
    try {
      const illustration = (await cutIllustration(source, file, font)) as Illustration;
      // The search stays inside the frame: 140 from the left and from the bottom
      expect(illustration.x).toBe(140);
      expect(illustration.y + illustration.height).toBe(3600 - 140);
    } finally {
      fs.rmSync(path.dirname(file), { recursive: true, force: true });
    }
  });

  it('returns nothing for a poster without an illustration and fails when the PNG has none', async () => {
    expect(await cutIllustration(poster(line(800, '')), '/nowhere.png', font)).toBeUndefined();
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'cut-')), 'a-print.png');
    try {
      await sharp({ create: { width: 2400, height: 3600, channels: 3, background: '#ffffff' } }).png().toFile(file);
      await expect(cutIllustration(source, file, font)).rejects.toThrow('no illustration found');
    } finally {
      fs.rmSync(path.dirname(file), { recursive: true, force: true });
    }
  });

  it('draws the emoji of every committed single-law poster as the Noto Emoji vector artwork, in the SVGs and the outlined SVGs', () => {
    let singles = 0;
    for (const directory of ['svg', 'svg-outlined']) {
      for (const file of fs.readdirSync(path.join(postersDirectory, directory)).filter((name) => name.endsWith('-print.svg'))) {
        const svg = fs.readFileSync(path.join(postersDirectory, directory, file), 'utf-8');
        if (!svg.includes('<g id="illustration"')) continue;
        singles += 1;
        expect(svg, file).toContain('<svg id="emoji" x="310" y="-46" width="980" height="980" viewBox="0 0 128 128">');
        expect(svg, file).not.toMatch(/Apple Color Emoji|<image\b/);
        if (directory === 'svg-outlined') expect(svg, file).not.toContain('<text');
      }
    }
    expect(singles).toBe(78);
  });
});

describe('writing the outlined posters', () => {
  it('writes one outlined SVG per print SVG and removes the ones of posters that are gone', async () => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'outline-'));
    try {
      fs.mkdirSync(path.join(directory, 'svg', 'fonts'), { recursive: true });
      fs.mkdirSync(path.join(directory, 'png'));
      fs.mkdirSync(path.join(directory, 'svg-outlined'));
      fs.copyFileSync(FONT_FILE, path.join(directory, 'svg', 'fonts', path.basename(FONT_FILE)));
      fs.writeFileSync(path.join(directory, 'svg', 'a-print.svg'), poster(line(800, ' letter-spacing="-5"')));
      fs.writeFileSync(path.join(directory, 'svg', 'notes.txt'), 'x');
      await sharp({ create: { width: 2400, height: 3600, channels: 3, background: '#ffffff' } }).png().toFile(path.join(directory, 'png', 'a-print.png'));
      fs.writeFileSync(path.join(directory, 'svg-outlined', 'gone-print.svg'), 'old');
      expect(await writeOutlinedSvgs(directory)).toEqual(['a-print.svg']);
      expect(fs.readdirSync(path.join(directory, 'svg-outlined'))).toEqual(['a-print.svg']);
      expect(fs.readFileSync(path.join(directory, 'svg-outlined', 'a-print.svg'), 'utf-8')).toContain('<path id="law"');
    } finally {
      fs.rmSync(directory, { recursive: true, force: true });
    }
  });
});
