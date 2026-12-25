import sharp from 'sharp';
import { mkdir, stat } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';

const source = resolve('assets/brand/text.png');
const output = resolve('public/text.webp');

async function main() {
  await mkdir(dirname(output), { recursive: true });
  const sourceInfo = await stat(source);
  await sharp(source)
    .rotate()
    .resize({ width: 128, height: 128, fit: 'inside', withoutEnlargement: true })
    .webp({ quality: 82, effort: 6, smartSubsample: true })
    .toFile(output);

  const outputInfo = await stat(output);
  const savedPercent = Math.max(0, Math.round((1 - outputInfo.size / sourceInfo.size) * 100));
  console.log(
    '[MZS brand] text.png → text.webp: ' +
    sourceInfo.size.toLocaleString('en-US') + ' B → ' +
    outputInfo.size.toLocaleString('en-US') + ' B (' + savedPercent + '% smaller)'
  );
}

main().catch(error => {
  console.error('[MZS brand] Failed to optimize text logo:', error);
  process.exitCode = 1;
});
