// Optional maintenance step after replacing an original. Builds use the checked-in
// WebP files directly, so a browser is not a prerequisite for Vite or offline use.
import { readFile, writeFile } from 'node:fs/promises';
import { chromium } from '@playwright/test';

const assets = new URL('../src/assets/', import.meta.url);
const browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL });
try {
  const page = await browser.newPage();
  for (const [input, output, quality] of [
    ['parchment-texture.png', 'parchment-texture.webp', 0.8],
    ['pets/vexa/spritesheet.webp', 'pets/vexa/vexa-atlas.webp', 0.93]
  ]) {
    const bytes = await readFile(new URL(input, assets));
    const mime = input.endsWith('.png') ? 'image/png' : 'image/webp';
    const data = await page.evaluate(async ({ url, quality }) => {
      const original = new Image();
      original.src = url;
      await original.decode();
      const canvas = document.createElement('canvas');
      canvas.width = original.naturalWidth;
      canvas.height = original.naturalHeight;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      ctx.drawImage(original, 0, 0);
      const compressed = new Image();
      compressed.src = canvas.toDataURL('image/webp', quality);
      await compressed.decode();
      if (!compressed.src.startsWith('data:image/webp;') ||
          compressed.naturalWidth !== canvas.width || compressed.naturalHeight !== canvas.height) {
        throw new Error('Invalid WebP dimensions or encoding');
      }
      const pixels = () => ctx.getImageData(0, 0, canvas.width, canvas.height).data;
      const before = pixels();
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(compressed, 0, 0);
      const after = pixels();
      for (let i = 3; i < before.length; i += 4) {
        if (before[i] !== after[i]) throw new Error('WebP alpha channel changed');
      }
      return compressed.src.split(',')[1];
    }, { url: `data:${mime};base64,${bytes.toString('base64')}`, quality });
    const compressed = Buffer.from(data, 'base64');
    if (compressed.length >= bytes.length) throw new Error(`No savings for ${input}`);
    await writeFile(new URL(output, assets), compressed);
    console.log(output, bytes.length, '->', compressed.length, 'bytes');
  }
} finally {
  await browser.close();
}
