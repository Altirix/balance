import { deflateSync } from 'node:zlib';

/*
 * Small crafted PDFs of the 0.6 review (IP-1 to IP-3), made in code: each is a few kB and asks
 * pdf.js or the app for far more work than its size. Every one passes the server's stored-PDF
 * check (header, `%%EOF`, no active content).
 */

type Body = string | Uint8Array;

/** A PDF of numbered objects (object 1 is the catalog) with a valid cross-reference table. */
function pdf(objects: readonly Body[]): Uint8Array {
  const parts: Buffer[] = [Buffer.from('%PDF-1.7\n')];
  const offsets: number[] = [];
  let length = parts[0]?.length ?? 0;
  objects.forEach((body, i) => {
    offsets.push(length);
    const part = Buffer.concat([
      Buffer.from(`${i + 1} 0 obj\n`),
      Buffer.from(body),
      Buffer.from('\nendobj\n'),
    ]);
    parts.push(part);
    length += part.length;
  });
  const rows = offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('');
  const size = objects.length + 1;
  parts.push(
    Buffer.from(
      `xref\n0 ${size}\n0000000000 65535 f \n${rows}trailer\n<< /Size ${size} /Root 1 0 R >>\nstartxref\n${length}\n%%EOF\n`,
    ),
  );
  return new Uint8Array(Buffer.concat(parts));
}

function stream(dict: string, data: Body): Uint8Array {
  const bytes = Buffer.from(data);
  return Buffer.concat([
    Buffer.from(`<< ${dict} /Length ${bytes.length} >>\nstream\n`),
    bytes,
    Buffer.from('\nendstream'),
  ]);
}

/** One page `width` by `height` points with these resources and drawing. */
function onePage(width: number, height: number, resources: string, content: Body): Body[] {
  return [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${width} ${height}] /Resources << ${resources} >> /Contents 4 0 R >>`,
    stream('/Filter /FlateDecode', deflateSync(content)),
  ];
}

/** A page that paints one black RGB picture `side` by `side` pixels, deflated twice. */
export function imageBombPdf(side: number): Uint8Array {
  const data = deflateSync(deflateSync(Buffer.alloc(side * side * 3), { level: 9 }), { level: 9 });
  return pdf([
    ...onePage(200, 200, '/XObject << /Im 5 0 R >>', 'q 200 0 0 200 0 0 cm /Im Do Q'),
    stream(
      `/Type /XObject /Subtype /Image /Width ${side} /Height ${side} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter [/FlateDecode /FlateDecode]`,
      data,
    ),
  ]);
}

/** A page of `count` one-letter text lines 2 points apart (none share a row). */
export function manyLinesPdf(count: number): Uint8Array {
  const height = count * 2 + 10;
  const lines = '(x) Tj 0 -2 Td '.repeat(count);
  return pdf([
    ...onePage(595, height, '/Font << /F1 5 0 R >>', `BT /F1 1 Tf 10 ${height - 5} Td ${lines}ET`),
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ]);
}

/** A page 1 point wide and `height` points tall that paints a 1 by 1 picture (a "scan"). */
export function tallPagePdf(height: number): Uint8Array {
  return pdf([
    ...onePage(1, height, '/XObject << /Im 5 0 R >>', `q 1 0 0 ${height} 0 0 cm /Im Do Q`),
    stream(
      '/Type /XObject /Subtype /Image /Width 1 /Height 1 /ColorSpace /DeviceGray /BitsPerComponent 8',
      new Uint8Array([0]),
    ),
  ]);
}

/** A page `width` by `height` points with one line of text. */
export function sizedPagePdf(width: number, height: number): Uint8Array {
  return pdf([
    ...onePage(width, height, '/Font << /F1 5 0 R >>', 'BT /F1 12 Tf 10 10 Td (Gas) Tj ET'),
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ]);
}
