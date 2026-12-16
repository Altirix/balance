import { describe, expect, it } from 'vitest';
import {
  CreateGroupRequest,
  CreateGroupResponse,
  GROUP_TOKEN_BYTES,
  GROUP_TOKEN_LENGTH,
  GroupResponse,
  GroupToken,
  isGroupTokenFormat,
  isKnownTimeZone,
  MAX_INITIAL_MEMBERS,
  newId,
} from '../src/index';

/** Encodes bytes as base64url without padding, as a browser client does. */
function encode(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString('base64url');
}

function createBody(extra = 0) {
  const groupId = newId();
  const creator = newId();
  const env = (entityId: string) => ({
    id: newId(),
    group_id: groupId,
    entity_id: entityId,
    base_version: 0,
    author_kind: 'member',
    author_member_id: creator,
    device_id: 'dA-0123456789',
    batch_id: null,
    client_ts: '2026-01-01T09:00:00.000Z',
    schema_version: 1,
  });
  const member = (id: string, name: string) => ({
    ...env(id),
    type: 'member.added',
    entity_type: 'member',
    payload: {
      name,
      periods: [{ join_date: '2026-01-01', leave_date: null }],
      payment_handles: [],
    },
  });
  return {
    groupId,
    body: {
      events: [
        {
          ...env(groupId),
          type: 'group.created',
          entity_type: 'group',
          payload: { name: 'Flat 3', base_currency: 'EUR', time_zone: 'Europe/Berlin' },
        } as Record<string, unknown>,
        member(creator, 'Ana') as Record<string, unknown>,
        ...Array.from({ length: extra }, (_, i) => member(newId(), `M${i}`)),
      ],
    },
  };
}

describe('GroupToken', () => {
  it('accepts canonical 128-bit base64url tokens', () => {
    expect(GROUP_TOKEN_BYTES * 8).toBe(128);
    expect(GROUP_TOKEN_LENGTH).toBe(22);
    for (let i = 0; i < 50; i += 1) {
      const token = encode(crypto.getRandomValues(new Uint8Array(GROUP_TOKEN_BYTES)));
      expect(GroupToken.safeParse(token).success).toBe(true);
    }
    expect(isGroupTokenFormat(encode(new Uint8Array(16).fill(255)))).toBe(true);
  });

  it('rejects other lengths, padding, alphabets, and non-zero unused bits', () => {
    const token = encode(new Uint8Array(16).fill(7));
    for (const bad of [
      `${token}=`,
      token.slice(1),
      `${token}A`,
      `${token.slice(0, 21)}B`,
      `${token.slice(0, 21)}+`,
      `${token.slice(0, 20)}/A`,
      encode(new Uint8Array(15)),
      encode(new Uint8Array(17)),
      '',
      42,
      null,
    ]) {
      expect(isGroupTokenFormat(bad)).toBe(false);
    }
  });
});

describe('CreateGroupRequest', () => {
  it('accepts group.created, the creator, and extra members', () => {
    expect(CreateGroupRequest.safeParse(createBody(2).body).success).toBe(true);
    expect(isKnownTimeZone('Europe/Berlin')).toBe(true);
  });

  it('rejects a wrong order, unknown zone, other author, too many members, and a token', () => {
    const reversed = createBody();
    reversed.body.events.reverse();
    const zone = createBody();
    (zone.body.events[0]!.payload as { time_zone: string }).time_zone = 'Mars/Olympus';
    const author = createBody();
    author.body.events[1]!.author_member_id = newId();
    const many = createBody(MAX_INITIAL_MEMBERS);
    const withToken = { ...createBody().body, token: encode(new Uint8Array(16)) };
    for (const body of [reversed.body, zone.body, author.body, many.body, withToken]) {
      expect(CreateGroupRequest.safeParse(body).success).toBe(false);
    }
  });
});

describe('group responses', () => {
  it('checks the create and metadata responses', () => {
    const groupId = newId();
    const result = {
      id: newId(),
      status: 'inserted',
      seq: 1,
      conflict: false,
      code: null,
      reason: null,
      entity_version: null,
      server_ts: null,
      clock_ahead: false,
    };
    const created = { group_id: groupId, head_seq: 1, results: [result] };
    expect(CreateGroupResponse.safeParse(created).success).toBe(true);
    expect(CreateGroupResponse.safeParse({ ...created, token: 'x' }).success).toBe(false);
    const meta = {
      id: groupId,
      name: 'Flat 3',
      base_currency: 'EUR',
      time_zone: 'Europe/Berlin',
      head_seq: 2,
      pin_set: false,
    };
    expect(GroupResponse.safeParse(meta).success).toBe(true);
    // The PIN flag is required; the PIN itself or its hash is never a field.
    expect(GroupResponse.safeParse({ ...meta, pin_set: undefined }).success).toBe(false);
    expect(GroupResponse.safeParse({ ...meta, pin_hash: 'x' }).success).toBe(false);
    expect(GroupResponse.safeParse({ ...meta, head_seq: -1 }).success).toBe(false);
  });
});
