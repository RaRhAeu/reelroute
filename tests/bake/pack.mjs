import { readFileSync, readdirSync, writeFileSync } from 'node:fs';

const [source, target, name, credit] = process.argv.slice(2);
const rows = readdirSync(source)
  .filter((file) => /^e[\d.]+\.webp$/.test(file))
  .map((file) => ({ elevation: Math.round(Number(file.slice(1, -5))), file }))
  .sort((a, b) => a.elevation - b.elevation)
  .map(({ elevation, file }) => ({
    elevation,
    count: elevation >= 89 ? 1 : 48,
    image: `data:image/webp;base64,${readFileSync(`${source}/${file}`).toString('base64')}`,
  }));
writeFileSync(target, JSON.stringify({ format: 'reelroute-car-sprites', version: 1, name, credit, frame: 256, body: 200, columns: 8, rows }));
console.log('packed', rows.map((row) => `${row.elevation}:${row.count}`).join(' '), '->', target);
