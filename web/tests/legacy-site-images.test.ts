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

// The retired /murphy/links.html page showed these banners. A crawler that follows its redirect still asks for them
// under /img/ (about 34 addresses in the 10 December 404 report), so they stay published.
describe('images of the retired links page', () => {
  it.each([
    ['thesumlogo.gif', 225, 81],
    ['murphyandynamics.gif', 371, 60],
    ['ebauminsane.gif', 88, 31],
    ['HumorColumnistCom.gif', 600, 60],
    ['INVIS-A-WHEEL.gif', 80, 80],
  ])('%s is a %ix%i GIF', (name, width, height) => {
    const bytes = readFileSync(join(imgDir, name));
    expect(bytes.subarray(0, 3).toString('ascii')).toBe('GIF');
    expect(bytes.readUInt16LE(6)).toBe(width);
    expect(bytes.readUInt16LE(8)).toBe(height);
  });

  it('cheeringcharms.jpg is a 400x69 JPEG', () => {
    const bytes = readFileSync(join(imgDir, 'cheeringcharms.jpg'));
    expect([...bytes.subarray(0, 3)]).toEqual([0xff, 0xd8, 0xff]);
    // Walk the segments to the start-of-frame marker, which holds the height then the width.
    let offset = 2;
    while (bytes[offset] === 0xff && ![0xc0, 0xc1, 0xc2].includes(bytes[offset + 1] ?? 0)) {
      offset += 2 + bytes.readUInt16BE(offset + 2);
    }
    expect(bytes.readUInt16BE(offset + 5)).toBe(69);
    expect(bytes.readUInt16BE(offset + 7)).toBe(400);
  });
});
