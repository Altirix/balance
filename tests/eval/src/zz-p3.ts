import { readFileSync } from 'node:fs';
import { parseReceiptText, type OcrPage, type OcrLine } from '@balance/core';
const pages = JSON.parse(readFileSync('/tmp/claude-0/s/564667834174/scratchpad/x/tall.json', 'utf8')) as OcrPage[];
const mode = process.argv[2];
let top = 0;
const lines: OcrLine[] = [];
for (const p of pages) { for (const l of p.lines) lines.push(mode === 'nobox' ? { text: l.text } : { ...l, bbox: { ...l.bbox!, y0: l.bbox!.y0 + top, y1: l.bbox!.y1 + top } }); top += p.height!; }
const single = mode === 'one' ? pages[1]! : { lines };
const r = parseReceiptText(single, { currency: 'GBP', locale: 'en' });
console.log(r.draft.items.length, JSON.stringify(r.draft.items.filter((i) => !/^Item \d+$/.test(i.name)).slice(0, 3)), r.warnings.map((w) => w.code));
const names = new Set(r.draft.items.map((i) => i.name));
console.log([...Array(150)].map((_, i) => `Item ${i + 1}`).filter((n) => !names.has(n)).slice(0, 10));
