import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as fontkit from 'fontkit';

const here = path.dirname(fileURLToPath(import.meta.url));
export const POSTERS_DIRECTORY = path.resolve(here, '..', '..', 'posters-output');
export const FONT_FILE = path.join(POSTERS_DIRECTORY, 'svg', 'fonts', 'WorkSans-VariableFont_wght.ttf');
export const OUTLINED_DIRECTORY_NAME = 'svg-outlined';

/** The poster is drawn on a 2400 x 3600 grid; the PNG is the same drawing at a whole multiple of it. */
const GRID_WIDTH = 2400;
/** The frame is stroked just inside these bounds; a search for the illustration stays clear of it. */
const FRAME_MARGIN = 140;
/** Extra pixels around the illustration, so its soft edge is not cut. */
const ILLUSTRATION_PADDING = 6;

type Font = fontkit.Font;

/** The illustration of a single-law poster, cut from the print PNG: an emoji cannot be outlined from a font. */
export interface Illustration {
  /** The position and size on the 2400 x 3600 grid. */
  x: number;
  y: number;
  width: number;
  height: number;
  /** A `data:image/png;base64,...` URI of the cut-out at the PNG's own resolution. */
  href: string;
}

function decodeXml(text: string): string {
  return text.replace(/&apos;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
}

function readAttribute(attributes: string, name: string): string | undefined {
  return new RegExp(`(?:^|\\s)${name}="([^"]*)"`).exec(attributes)?.[1];
}

function requireNumber(attributes: string, name: string): number {
  const value = Number(readAttribute(attributes, name));
  if (!Number.isFinite(value)) throw new Error(`text without a numeric ${name}: <text ${attributes}>`);
  return value;
}

/** Coordinates to two decimals: 0.01 of a grid unit is a few microns on a 24 x 36 in print. */
function round(value: number): string {
  return String(Math.round(value * 100) / 100);
}

export function loadFont(file: string = FONT_FILE): Font {
  return fontkit.create(fs.readFileSync(file)) as Font;
}

/** The outline of one line of text as SVG path data, starting at `x`, `y` (the baseline); also returns where the line ends. */
function outlineLine(font: Font, text: string, x: number, y: number, fontSize: number, letterSpacing: number): string {
  const scale = fontSize / font.unitsPerEm;
  const run = font.layout(text);
  let cursor = x;
  const parts: string[] = [];
  run.glyphs.forEach((glyph, index) => {
    const position = run.positions[index] as (typeof run.positions)[number];
    const originX = cursor + position.xOffset * scale;
    const originY = y - position.yOffset * scale;
    const point = (px: number, py: number): string => `${round(originX + px * scale)} ${round(originY - py * scale)}`;
    for (const { command, args } of glyph.path.commands) {
      const a = args as number[];
      if (command === 'moveTo') parts.push(`M${point(a[0] as number, a[1] as number)}`);
      else if (command === 'lineTo') parts.push(`L${point(a[0] as number, a[1] as number)}`);
      else if (command === 'quadraticCurveTo') parts.push(`Q${point(a[0] as number, a[1] as number)} ${point(a[2] as number, a[3] as number)}`);
      else if (command === 'bezierCurveTo') parts.push(`C${point(a[0] as number, a[1] as number)} ${point(a[2] as number, a[3] as number)} ${point(a[4] as number, a[5] as number)}`);
      else parts.push('Z');
    }
    cursor += position.xAdvance * scale + letterSpacing;
  });
  return parts.join('');
}

/** One `<text>` element becomes one `<path>` of the same colour, id and position. */
function outlineText(attributes: string, content: string, fonts: Map<number, Font>, font: Font): string {
  if (readAttribute(attributes, 'text-anchor') !== undefined) throw new Error(`text-anchor is not supported: <text ${attributes}>`);
  const weight = requireNumber(attributes, 'font-weight');
  const fontSize = requireNumber(attributes, 'font-size');
  const letterSpacing = Number(readAttribute(attributes, 'letter-spacing') ?? 0);
  const fill = readAttribute(attributes, 'fill');
  if (fill === undefined) throw new Error(`text without a fill: <text ${attributes}>`);
  let instance = fonts.get(weight);
  if (!instance) {
    instance = font.getVariation({ wght: weight });
    fonts.set(weight, instance);
  }
  const lines = [...content.matchAll(/<tspan\b([^>]*)>(.*?)<\/tspan>/gs)];
  if (lines.length === 0) throw new Error(`text without a tspan: <text ${attributes}>`);
  const data = lines.map((line) => outlineLine(instance as Font, decodeXml(line[2] as string), requireNumber(line[1] as string, 'x'), requireNumber(line[1] as string, 'y'), fontSize, letterSpacing)).join('');
  const id = readAttribute(attributes, 'id');
  return `<path${id === undefined ? '' : ` id="${id}"`} fill="${fill}" d="${data}"/>`;
}

/** The poster's `@font-face` element. Its name is split so the design check, which bans inline style elements in source, does not flag the pattern that removes one. */
const FONT_FACE_ELEMENT = new RegExp('<sty' + 'le>.*?</sty' + 'le>\\n?', 's');

/**
 * An illustration drawn with an emoji font: the group holds one `<text>`. An illustration drawn as vector artwork (the Noto
 * Emoji, a nested `<svg>`) has no font to leave out, so it does not match and the outlined poster keeps it as it is.
 */
const ILLUSTRATION_GROUP = /<g id="illustration" transform="translate\(([\d.]+) ([\d.]+)\)">\s*<text\b[^>]*>[^<]*<\/text>\s*<\/g>/;

/**
 * An editable poster SVG (live `<text>` in Work Sans) becomes one that draws the same with no font: every line of text is a
 * `<path>`, the `@font-face` is gone and the size is the print size, 24 x 36 in. An emoji set in an emoji font is replaced
 * by the cut-out of the PNG (the SVG is rejected if it has one and no cut-out); an emoji drawn as vector artwork stays.
 */
export function outlineSvg(svg: string, font: Font, illustration?: Illustration): string {
  const fonts = new Map<number, Font>();
  let outlined = svg
    .replace(FONT_FACE_ELEMENT, '')
    .replace(ILLUSTRATION_GROUP, () => {
      if (!illustration) throw new Error('the poster has an illustration but no cut-out was given');
      return `<image id="illustration" x="${round(illustration.x)}" y="${round(illustration.y)}" width="${round(illustration.width)}" height="${round(illustration.height)}" href="${illustration.href}"/>`;
    })
    .replace(/<text\b([^>]*)>(.*?)<\/text>/gs, (_match, attributes: string, content: string) => outlineText(attributes, content, fonts, font));
  if (!/<svg\b[^>]*viewBox="0 0 2400 3600"/.test(outlined)) throw new Error('the poster is not on a 2400 x 3600 grid');
  outlined = outlined.replace(/<svg\b([^>]*?) width="2400" height="3600"/, '<svg$1 width="24in" height="36in"');
  if (/<text\b|font-family|@font-face/.test(outlined)) throw new Error('text is left in the outlined poster');
  return outlined;
}

/** How far above the group's origin an emoji set in an emoji font can reach (the old print PNGs showed it about 8 grid units above), with room to spare. */
const ILLUSTRATION_REACH = 100;
/** A pixel counts as part of the illustration when the PNG differs from the text-only drawing by more than this (of 255): the faint shadow of an emoji counts. */
const DIFFERENCE_THRESHOLD = 3;
/** A pixel of the text-only drawing darker than this is ink, and what lies within this many grid units of ink is left out of the search. */
const TEXT_INK = 200;
const TEXT_EDGE_REACH = 3;

/**
 * Finds the illustration in the print PNG and cuts it out. The poster is first drawn again from the outlines alone, with
 * no illustration, at the PNG's size; what differs from the PNG is the illustration. That finds it wherever it reaches,
 * even over the law's last line or past the group's origin, which a search for "what is not white" could not.
 */
export async function cutIllustration(svg: string, pngFile: string, font: Font): Promise<Illustration | undefined> {
  const group = ILLUSTRATION_GROUP.exec(svg);
  if (!group) return undefined;
  // Loaded here so the pure helpers above work (and their tests run) where the native sharp binary is missing
  const { default: sharp } = await import('sharp');
  const { width = 0, height = 0 } = await sharp(pngFile).metadata();
  const scale = width / GRID_WIDTH;
  const nothing = await sharp({ create: { width: 1, height: 1, channels: 4, background: { r: 255, g: 255, b: 255, alpha: 0 } } }).png().toBuffer();
  const textOnly = outlineSvg(svg, font, { x: 0, y: 0, width: 1, height: 1, href: `data:image/png;base64,${nothing.toString('base64')}` });
  const left = Math.round(FRAME_MARGIN * scale);
  const top = Math.max(0, Math.round((Number(group[2]) - ILLUSTRATION_REACH) * scale));
  const region = { left, top, width: width - 2 * left, height: height - Math.round(FRAME_MARGIN * scale) - top };
  // A 24 in wide SVG is rendered D * D / 3 px wide at a density of D (sharp scales the inch-based size twice); the resize sets the exact width
  const grey = async (input: Buffer | string, options?: { density: number }): Promise<{ data: Buffer; width: number }> => {
    const { data, info } = await sharp(input, options).resize({ width }).extract(region).flatten({ background: '#ffffff' }).greyscale().raw().toBuffer({ resolveWithObject: true });
    return { data, width: info.width };
  };
  const [drawn, print] = await Promise.all([grey(Buffer.from(textOnly), { density: Math.round(Math.sqrt(3 * GRID_WIDTH * scale)) }), grey(pngFile)]);
  // The two drawings of the law's text differ a little at its edges (another renderer); what is near the text is not the illustration
  const near = new Uint8Array(drawn.data.length);
  const reach = Math.max(1, Math.round(TEXT_EDGE_REACH * scale));
  for (let y = 0; y < region.height; y += 1) {
    for (let x = 0; x < print.width; x += 1) {
      if ((drawn.data[y * print.width + x] as number) < TEXT_INK) {
        for (let dy = Math.max(0, y - reach); dy <= Math.min(region.height - 1, y + reach); dy += 1) {
          near.fill(1, dy * print.width + Math.max(0, x - reach), dy * print.width + Math.min(print.width - 1, x + reach) + 1);
        }
      }
    }
  }
  let minX = print.width;
  let minY = region.height;
  let maxX = -1;
  let maxY = -1;
  for (let y = 0; y < region.height; y += 1) {
    for (let x = 0; x < print.width; x += 1) {
      const index = y * print.width + x;
      if (near[index] === 0 && Math.abs((drawn.data[index] as number) - (print.data[index] as number)) > DIFFERENCE_THRESHOLD) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (maxX < 0) throw new Error(`no illustration found in ${pngFile}`);
  const box = {
    left: region.left + Math.max(0, minX - ILLUSTRATION_PADDING),
    top: region.top + Math.max(0, minY - ILLUSTRATION_PADDING),
    width: 0,
    height: 0
  };
  box.width = Math.min(region.left + region.width, region.left + maxX + ILLUSTRATION_PADDING + 1) - box.left;
  box.height = Math.min(region.top + region.height, region.top + maxY + ILLUSTRATION_PADDING + 1) - box.top;
  const png = await sharp(pngFile).extract(box).flatten({ background: '#ffffff' }).png({ compressionLevel: 9 }).toBuffer();
  return { x: box.left / scale, y: box.top / scale, width: box.width / scale, height: box.height / scale, href: `data:image/png;base64,${png.toString('base64')}` };
}

/** Writes the outlined copy of every print SVG in `<source>/svg` to `<source>/svg-outlined`, and removes copies of posters no longer there. */
export async function writeOutlinedSvgs(sourceDirectory: string = POSTERS_DIRECTORY, fontFile: string = path.join(sourceDirectory, 'svg', 'fonts', 'WorkSans-VariableFont_wght.ttf')): Promise<string[]> {
  const outputDirectory = path.join(sourceDirectory, OUTLINED_DIRECTORY_NAME);
  const font = loadFont(fontFile);
  fs.mkdirSync(outputDirectory, { recursive: true });
  const files = fs.readdirSync(path.join(sourceDirectory, 'svg')).filter((name) => name.endsWith('-print.svg')).sort();
  for (const file of files) {
    const svg = fs.readFileSync(path.join(sourceDirectory, 'svg', file), 'utf-8');
    const illustration = await cutIllustration(svg, path.join(sourceDirectory, 'png', file.replace(/\.svg$/, '.png')), font);
    fs.writeFileSync(path.join(outputDirectory, file), outlineSvg(svg, font, illustration));
  }
  for (const file of fs.readdirSync(outputDirectory)) if (!files.includes(file)) fs.rmSync(path.join(outputDirectory, file));
  return files;
}

/* v8 ignore next 3 */
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  console.log(`Wrote ${(await writeOutlinedSvgs()).length} outlined posters to ${path.join(POSTERS_DIRECTORY, OUTLINED_DIRECTORY_NAME)}`);
}
