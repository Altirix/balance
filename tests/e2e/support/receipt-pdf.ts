import type { Browser } from '@playwright/test';

/*
 * Synthetic receipt PDFs and screenshots for the PDF specs (02 Architecture 13.6), made in the
 * test run by the test's own Chromium: `page.pdf()` prints HTML to a PDF with a real text layer,
 * `page.screenshot()` makes a long app screenshot. Every shop, item and number is invented.
 */

/** Prints HTML to a PDF of the given page size (CSS lengths). */
export async function htmlPdf(
  browser: Browser,
  html: string,
  size: { width: string; height: string },
): Promise<Buffer> {
  const context = await browser.newContext();
  try {
    const page = await context.newPage();
    await page.setContent(html, { waitUntil: 'load' });
    return await page.pdf({
      width: size.width,
      height: size.height,
      printBackground: true,
      margin: { top: '0', right: '0', bottom: '0', left: '0' },
    });
  } finally {
    await context.close();
  }
}

/** A full-page PNG screenshot of HTML at `width` CSS pixels and the given pixel ratio. */
export async function htmlScreenshot(
  browser: Browser,
  html: string,
  width: number,
  scale: number,
): Promise<Buffer> {
  const context = await browser.newContext({
    viewport: { width, height: 800 },
    deviceScaleFactor: scale,
  });
  try {
    const page = await context.newPage();
    await page.setContent(html, { waitUntil: 'load' });
    return await page.screenshot({ fullPage: true, type: 'png' });
  } finally {
    await context.close();
  }
}

/** Rows of a till receipt: left text and right text. */
export type TillRow = readonly [string, string];

/** Line height of the till receipt in CSS pixels, and the top margin. */
export const TILL_ROW = 22;
export const TILL_TOP = 24;

/** A narrow till receipt (80 mm wide) in a monospace font, one row per line. */
export function tillHtml(rows: readonly TillRow[]): string {
  const body = rows
    .map(([l, r]) => `<div class="r"><span>${l}</span><span>${r}</span></div>`)
    .join('');
  return `<!doctype html><html><head><style>
    @page { margin: 0 }
    body { margin: 0; padding: ${TILL_TOP}px 18px; font: 15px/${TILL_ROW}px "DejaVu Sans Mono", monospace; color: #000; }
    .r { display: flex; justify-content: space-between; height: ${TILL_ROW}px; white-space: pre; }
  </style></head><body>${body}</body></html>`;
}

/** An A4 invoice table: description, quantity, unit price, VAT rate, total. */
export function tableHtml(
  rows: readonly (readonly [string, string, string, string, string])[],
  foot: readonly TillRow[],
): string {
  const tr = rows
    .map((r) => `<tr>${r.map((c, i) => `<td class="c${i}">${c}</td>`).join('')}</tr>`)
    .join('');
  const tf = foot
    .map(([l, r]) => `<tr><td colspan="4" class="c0">${l}</td><td class="c4">${r}</td></tr>`)
    .join('');
  return `<!doctype html><html><head><style>
    body { margin: 40px; font: 13px Arial, sans-serif; }
    h1 { font-size: 20px; } p { margin: 2px 0; }
    table { width: 100%; border-collapse: collapse; margin-top: 24px; }
    td, th { padding: 6px 4px; } .c0 { text-align: left } .c1, .c2, .c3, .c4 { text-align: right }
    th { border-bottom: 1px solid #000; }
  </style></head><body>
    <h1>Harbour Hardware Ltd</h1><p>12 Example Street, Testville</p><p>Invoice 0001 &#183; 01/02/2026</p>
    <table><thead><tr><th class="c0">Description</th><th class="c1">Qty</th><th class="c2">Unit price</th><th class="c3">VAT</th><th class="c4">Total</th></tr></thead>
    <tbody>${tr}${tf}</tbody></table>
    <p style="margin-top:30px">Paid by card. Thank you for shopping with us.</p>
    <p>Loyalty points earned: 42</p>
  </body></html>`;
}

/**
 * A scanned page: the till receipt drawn on a canvas with a grey, noisy paper, put in the PDF as
 * a picture only, so the PDF has no text layer.
 */
export async function scannedPdf(browser: Browser, rows: readonly TillRow[]): Promise<Buffer> {
  const context = await browser.newContext();
  try {
    const page = await context.newPage();
    const dataUrl = await page.evaluate((lines) => {
      const width = 900;
      const row = 70;
      const height = row * lines.length + 120;
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (ctx === null) throw new Error('no canvas');
      ctx.fillStyle = '#e9e6df';
      ctx.fillRect(0, 0, width, height);
      // Paper grain: a scan is never one flat colour.
      const img = ctx.getImageData(0, 0, width, height);
      let seed = 7;
      for (let i = 0; i < img.data.length; i += 4) {
        seed = (seed * 1103515245 + 12345) & 0x7fffffff;
        const d = (seed % 21) - 10;
        img.data[i] = (img.data[i] ?? 0) + d;
        img.data[i + 1] = (img.data[i + 1] ?? 0) + d;
        img.data[i + 2] = (img.data[i + 2] ?? 0) + d;
      }
      ctx.putImageData(img, 0, 0);
      ctx.fillStyle = '#1a1a1a';
      ctx.font = '44px "DejaVu Sans Mono", monospace';
      ctx.textBaseline = 'top';
      lines.forEach(([l, r], i) => {
        ctx.textAlign = 'left';
        ctx.fillText(l, 40, 60 + i * row);
        ctx.textAlign = 'right';
        ctx.fillText(r, width - 40, 60 + i * row);
      });
      return canvas.toDataURL('image/png');
    }, rows as TillRow[]);
    await page.setContent(
      `<!doctype html><html><body style="margin:0"><img src="${dataUrl}" style="display:block;width:100%"></body></html>`,
      { waitUntil: 'load' },
    );
    return await page.pdf({
      width: '120mm',
      height: `${Math.round(((70 * rows.length + 120) / 900) * 120)}mm`,
      margin: { top: '0', right: '0', bottom: '0', left: '0' },
    });
  } finally {
    await context.close();
  }
}

/** A file part for `setInputFiles`. */
export const pdfPart = (name: string, buffer: Buffer) => ({
  name,
  mimeType: 'application/pdf',
  buffer,
});

/**
 * A small PDF written by hand with the standard Courier font, not embedded: the PDF library then
 * loads its own copy of the font from the app's origin (`/pdfjs/<version>/standard_fonts/`).
 */
export function courierPdf(rows: readonly TillRow[]): Buffer {
  const width = 226;
  const height = 40 + rows.length * 14;
  const esc = (s: string) => s.replace(/[\\()]/g, (c) => `\\${c}`);
  const ops = rows
    .map(([l, r], i) => {
      const y = height - 24 - i * 14;
      // Courier glyphs are 0.6 em wide: the right column ends at the right margin.
      const x = width - 12 - r.length * 6;
      return `BT /F1 10 Tf 12 ${y} Td (${esc(l)}) Tj ET BT /F1 10 Tf ${x} ${y} Td (${esc(r)}) Tj ET`;
    })
    .join('\n');
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${width} ${height}] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Courier /Encoding /WinAnsiEncoding >>',
    `<< /Length ${Buffer.byteLength(ops, 'latin1')} >>\nstream\n${ops}\nendstream`,
  ];
  let out = '%PDF-1.4\n';
  const offsets: number[] = [];
  objects.forEach((body, i) => {
    offsets.push(Buffer.byteLength(out, 'latin1'));
    out += `${i + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xref = Buffer.byteLength(out, 'latin1');
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const o of offsets) out += `${String(o).padStart(10, '0')} 00000 n \n`;
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}
