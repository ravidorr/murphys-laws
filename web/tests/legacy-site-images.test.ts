import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const imgDir = join(resolve(__dirname, '..'), 'public', 'img');

// The retired /murphy/about.html page showed these three images. A crawler that follows its 301 still asks for them
// under /img/, so they stay published instead of ending as 404s in the daily report.
describe('images of the retired about page', () => {
  it.each([
    ['trophy_smwh.gif', 100, 100],
    ['webshots_ywop_140x59.gif', 140, 59],
    ['murphys_law_site_screenshot.gif', 150, 115],
  ])('%s is a %ix%i GIF', (name, width, height) => {
    const bytes = readFileSync(join(imgDir, name));
    expect(bytes.subarray(0, 3).toString('ascii')).toBe('GIF');
    expect(bytes.readUInt16LE(6)).toBe(width);
    expect(bytes.readUInt16LE(8)).toBe(height);
  });
});
