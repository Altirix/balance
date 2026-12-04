import { describe, expect, it } from 'vitest';
import { GroupId, isUuidV7, newId } from '../src/index';

describe('ids', () => {
  it('makes valid UUIDv7 strings', () => {
    const id = newId();
    expect(isUuidV7(id)).toBe(true);
    expect(GroupId.parse(id)).toBe(id);
  });

  it('sorts IDs in creation order', () => {
    const list = Array.from({ length: 1000 }, () => newId());
    expect([...list].sort()).toEqual(list);
    expect(new Set(list).size).toBe(list.length);
  });

  it('rejects other UUID versions and bad shapes', () => {
    expect(isUuidV7('0189dcd5-5311-4d40-8db0-9496a2eef37b')).toBe(false);
    expect(isUuidV7('0189DCD5-5311-7D40-8DB0-9496A2EEF37B')).toBe(false);
    expect(isUuidV7('0189dcd5-5311-7d40-cdb0-9496a2eef37b')).toBe(false);
    expect(isUuidV7(42)).toBe(false);
  });
});
