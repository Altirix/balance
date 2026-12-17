import { describe, expect, it } from 'vitest';
import {
  AttachmentAddedPayload,
  MAX_ATTACHMENT_BYTES,
  MAX_PDF_ATTACHMENT_BYTES,
  isCleanPdf,
  newId,
  readPdfFile,
  sniffPdf,
} from '../src/index';

const pdf = (body: string, header = '%PDF-1.7', end = '%%EOF\n') =>
  new TextEncoder().encode(`${header}\n${body}\ntrailer << /Root 1 0 R >>\n${end}`);

describe('readPdfFile', () => {
  it('accepts a whole PDF with no active content', () => {
    const file = pdf('1 0 obj << /Type /Catalog /Pages 2 0 R /URI (x) >> endobj');
    expect(readPdfFile(file)).toEqual({ header: true, ended: true, active: [] });
    expect(isCleanPdf(file)).toBe(true);
  });

  it('knows the header versions and nothing else', () => {
    expect(sniffPdf(pdf('', '%PDF-2.0'))).toBe(true);
    expect(sniffPdf(pdf('', '%PDF-1.0'))).toBe(true);
    expect(sniffPdf(pdf('', '%PDF-3.0'))).toBe(false);
    expect(sniffPdf(pdf('', ' %PDF-1.4'))).toBe(false);
    expect(sniffPdf(new TextEncoder().encode('<html>'))).toBe(false);
  });

  it('finds active content, also behind #xx escapes, and not inside longer names', () => {
    expect(readPdfFile(pdf('<< /AA << /O 3 0 R >> /OpenAction 4 0 R >>')).active).toEqual([
      'AA',
      'OpenAction',
    ]);
    expect(readPdfFile(pdf('<< /S /J#61vaScript /J#53 (x) >>')).active).toEqual([
      'JavaScript',
      'JS',
    ]);
    expect(readPdfFile(pdf('<< /XFA [] /RichMedia 1 /EmbeddedFiles 2 >>')).active).toEqual([
      'EmbeddedFiles',
      'RichMedia',
      'XFA',
    ]);
    expect(readPdfFile(pdf('<< /JSON 1 /AAA 2 /Launcher 3 >>')).active).toEqual([]);
  });

  it('sees a PDF cut off before its end marker', () => {
    const file = pdf('x'.repeat(4000));
    expect(readPdfFile(file.slice(0, 2000)).ended).toBe(false);
    expect(isCleanPdf(file.slice(0, 2000))).toBe(false);
    expect(readPdfFile(pdf('', '%PDF-1.4', '%%EOF\n' + ' '.repeat(2000))).ended).toBe(false);
  });
});

describe('attachment.added with a PDF', () => {
  const base = {
    owner_type: 'expense',
    owner_id: newId(),
    width: 595,
    height: 842,
    sha256: 'a'.repeat(64),
  };

  it('takes a PDF up to its own limit, and keeps the photo limit for photos', () => {
    const ok = (mime: string, bytes: number) =>
      AttachmentAddedPayload.safeParse({ ...base, mime, bytes }).success;
    expect(ok('application/pdf', MAX_PDF_ATTACHMENT_BYTES)).toBe(true);
    expect(ok('application/pdf', MAX_PDF_ATTACHMENT_BYTES + 1)).toBe(false);
    expect(ok('image/webp', MAX_ATTACHMENT_BYTES)).toBe(true);
    expect(ok('image/webp', MAX_ATTACHMENT_BYTES + 1)).toBe(false);
    expect(ok('application/zip', 10)).toBe(false);
  });
});
