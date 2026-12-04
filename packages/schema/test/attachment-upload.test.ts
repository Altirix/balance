import { describe, expect, it } from 'vitest';
import {
  ATTACHMENT_SHA256_HEADER,
  AttachmentAddedPayload,
  AttachmentUploadResponse,
  MAX_ATTACHMENT_BYTES,
  MAX_ATTACHMENT_SIDE,
  newId,
} from '../src/index';

describe('attachment upload contract', () => {
  it('keeps the side limit in step with the attachment.added payload', () => {
    const base = {
      owner_type: 'expense',
      owner_id: newId(),
      mime: 'image/webp',
      bytes: 1000,
      sha256: 'a'.repeat(64),
    };
    expect(
      AttachmentAddedPayload.safeParse({ ...base, width: MAX_ATTACHMENT_SIDE, height: 1 }).success,
    ).toBe(true);
    expect(
      AttachmentAddedPayload.safeParse({ ...base, width: MAX_ATTACHMENT_SIDE + 1, height: 1 })
        .success,
    ).toBe(false);
    expect(MAX_ATTACHMENT_BYTES).toBe(2 * 1024 * 1024);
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
    expect(AttachmentUploadResponse.safeParse({ ...ok, width: 1601 }).success).toBe(false);
  });
});
