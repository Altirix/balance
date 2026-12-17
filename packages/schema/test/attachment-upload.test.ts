import { describe, expect, it } from 'vitest';
import {
  ATTACHMENT_SHA256_HEADER,
  AttachmentAddedPayload,
  AttachmentUploadResponse,
  MAX_ATTACHMENT_BYTES,
  MAX_ATTACHMENT_LONG_SIDE,
  MAX_ATTACHMENT_PIXELS,
  MAX_ATTACHMENT_SIDE,
  newId,
} from '../src/index';

describe('attachment upload contract', () => {
  const picture = {
    owner_type: 'expense',
    owner_id: newId(),
    mime: 'image/webp',
    bytes: 1000,
    sha256: 'a'.repeat(64),
  };
  const fits = (width: number, height: number) =>
    AttachmentAddedPayload.safeParse({ ...picture, width, height }).success;

  it('accepts a photo up to the side limit on both sides', () => {
    expect(fits(MAX_ATTACHMENT_SIDE, MAX_ATTACHMENT_SIDE)).toBe(true);
    expect(fits(MAX_ATTACHMENT_SIDE + 1, MAX_ATTACHMENT_SIDE + 1)).toBe(false);
    expect(MAX_ATTACHMENT_BYTES).toBe(2 * 1024 * 1024);
  });

  it('accepts a tall receipt picture up to the long side and pixel limits', () => {
    const tallest = MAX_ATTACHMENT_PIXELS / MAX_ATTACHMENT_SIDE;
    expect(fits(MAX_ATTACHMENT_SIDE, tallest)).toBe(true);
    expect(fits(MAX_ATTACHMENT_SIDE, tallest + 1)).toBe(false);
    expect(fits(600, MAX_ATTACHMENT_LONG_SIDE)).toBe(true);
    expect(fits(600, MAX_ATTACHMENT_LONG_SIDE + 1)).toBe(false);
    expect(fits(MAX_ATTACHMENT_LONG_SIDE, 600)).toBe(true);
  });

  it('names the hash header', () => {
    expect(ATTACHMENT_SHA256_HEADER).toBe('X-Attachment-Sha256');
  });

  it('parses an upload response and refuses extra keys', () => {
    const ok = {
      attachment_id: newId(),
      mime: 'image/jpeg',
      bytes: 10,
      width: 5,
      height: 5,
      sha256: 'b'.repeat(64),
    };
    expect(AttachmentUploadResponse.safeParse(ok).success).toBe(true);
    expect(AttachmentUploadResponse.safeParse({ ...ok, extra: 1 }).success).toBe(false);
    expect(AttachmentUploadResponse.safeParse({ ...ok, width: 1601, height: 1601 }).success).toBe(
      false,
    );
    expect(AttachmentUploadResponse.safeParse({ ...ok, width: null, height: null }).success).toBe(
      true,
    );
  });
});
