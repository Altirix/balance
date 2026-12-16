import { describe, expect, it } from 'vitest';
import {
  ClientEvent,
  CreateGroupRequest,
  IsoDate,
  Note,
  StoredEvent,
  Timestamp,
  TimeZone,
  hasForbiddenChars,
  isWellFormedText,
  label,
  newId,
  stripForbiddenChars,
} from '../src/index';
import { ids } from './fixtures';

const name = label(100);

function envelope(overrides: Record<string, unknown> = {}) {
  return {
    id: newId(),
    group_id: ids.group,
    entity_id: newId(),
    base_version: 0,
    author_kind: 'member',
    author_member_id: ids.ana,
    device_id: 'dA-0123456789',
    batch_id: null,
    client_ts: '2026-01-05T10:00:00.000Z',
    schema_version: 1,
    type: 'category.created',
    entity_type: 'category',
    payload: { name: 'Food', icon: 'x' },
    ...overrides,
  };
}

describe('F6: text and dates that the database cannot store', () => {
  it('rejects lone surrogates and NUL in labels and notes', () => {
    for (const bad of ['bad\ud800', 'bad\udc00x', '\ud800', 'a\u0000b']) {
      expect(name.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
      expect(Note.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
    }
    expect(isWellFormedText('emoji \u{1F600}')).toBe(true);
    expect(isWellFormedText('cut \ud83d')).toBe(false);
  });

  it('bounds dates and timestamps to the years 2000 to 2100', () => {
    for (const ok of ['2000-01-01', '2026-02-28', '2100-12-31']) {
      expect(IsoDate.safeParse(ok).success, ok).toBe(true);
    }
    for (const bad of ['0000-01-01', '1999-12-31', '2101-01-01', '9999-12-31', '2027-02-29']) {
      expect(IsoDate.safeParse(bad).success, bad).toBe(false);
    }
    expect(Timestamp.safeParse('2026-01-01T09:00:00.000Z').success).toBe(true);
    expect(Timestamp.safeParse('2026-01-01T09:00:00.123456789Z').success).toBe(true);
    for (const bad of [
      '0000-01-01T00:00:00.000Z',
      '1970-01-01T00:00:00.000Z',
      '9999-12-31T23:59:59.999Z',
      '2026-01-01T09:00:00+01:00',
    ]) {
      expect(Timestamp.safeParse(bad).success, bad).toBe(false);
    }
  });

  it('rejects a client event whose client_ts is year 0000', () => {
    expect(ClientEvent.safeParse(envelope({ client_ts: '0000-01-01T00:00:00.000Z' })).success).toBe(
      false,
    );
  });
});

describe('F7: reserved device ID', () => {
  it('rejects device "system" on a member-authored event, client and stored', () => {
    expect(ClientEvent.safeParse(envelope()).success).toBe(true);
    const result = ClientEvent.safeParse(envelope({ device_id: 'system' }));
    expect(result.error?.issues.map((i) => i.path)).toEqual([['device_id']]);
    const stored = {
      ...envelope({ device_id: 'system' }),
      seq: 1,
      entity_version: 1,
      conflict: false,
      server_ts: '2026-01-05T10:00:01.000Z',
    };
    expect(StoredEvent.safeParse(stored).success).toBe(false);
  });

  it('still accepts device "system" for a system author', () => {
    const system = envelope({ author_kind: 'system', author_member_id: null, device_id: 'system' });
    expect(ClientEvent.safeParse(system).success).toBe(true);
  });
});

describe('F8: invisible and bidi characters in display text', () => {
  it('rejects bidi controls, zero-width characters, and other format characters', () => {
    for (const bad of [
      'Ana\u202Egnp.exe',
      'Ana\u2066x\u2069',
      'An\u200Ba',
      'An\u200Da',
      'An\u200Ca',
      'Ana\u200E',
      'Ana\u00AD',
      'Ana\u2060',
      'Ana\u061C',
      '\u3164',
      'Ana\u0085',
    ]) {
      expect(name.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
      expect(Note.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
    }
  });

  it('turns a BOM inside a label into a visible space and rejects it inside a note', () => {
    expect(name.parse('\uFEFFAn\uFEFFa')).toBe('An a');
    expect(Note.safeParse('An\uFEFFa').success).toBe(false);
  });

  it('keeps real scripts and emoji sequences', () => {
    for (const ok of [
      'Zoë',
      'Ζωή',
      '王小明',
      'محمد',
      'می\u200Cخواهم',
      'क\u094D\u200Dष',
      'Ana \u{1F469}\u200D\u{1F4BB}',
      '\u{1F3F3}\uFE0F\u200D\u{1F308}',
      '\u{1F468}\u{1F3FD}\u200D\u{1F9B0}',
      '\u{1F3F4}\u{E0067}\u{E0062}\u{E0065}\u{E006E}\u{E0067}\u{E007F}',
    ]) {
      expect(name.safeParse(ok).success, JSON.stringify(ok)).toBe(true);
    }
  });

  it('normalises labels: NFC, trimmed, one space for each white space run', () => {
    expect(name.parse('  Zoe\u0308\t\u00A0 Smith \n')).toBe('Zoë Smith');
    expect(name.safeParse(' \t\u3000 ').success).toBe(false);
  });

  it('normalises notes to NFC and trims them, keeping line feeds inside', () => {
    expect(Note.parse('  Cafe\u0301\nline two \n')).toBe('Café\nline two');
    expect(hasForbiddenChars('a\nb', true)).toBe(false);
    expect(hasForbiddenChars('a\nb', false)).toBe(true);
    expect(Note.safeParse('a\rb').success).toBe(false);
  });
});

describe('F4: time zones', () => {
  it('accepts zones that Intl knows and UTC, rejects unknown ones', () => {
    for (const ok of ['UTC', 'Europe/Berlin', 'America/Argentina/Buenos_Aires', 'Etc/GMT+5']) {
      expect(TimeZone.safeParse(ok).success, ok).toBe(true);
    }
    for (const bad of ['Foo/Bar', 'Mars/Olympus_Mons', 'Europe/Berlin2', '+01:00', 'EST5EDT ']) {
      expect(TimeZone.safeParse(bad).success, bad).toBe(false);
    }
  });

  it('rejects group.updated with an unknown zone', () => {
    const event = envelope({
      entity_id: ids.group,
      base_version: 1,
      type: 'group.updated',
      entity_type: 'group',
      payload: { name: 'Flat', time_zone: 'Foo/Bar' },
    });
    expect(ClientEvent.safeParse(event).success).toBe(false);
    expect(
      ClientEvent.safeParse({ ...event, payload: { name: 'Flat', time_zone: 'Asia/Tokyo' } })
        .success,
    ).toBe(true);
  });
});

describe('F15: error messages do not echo input values', () => {
  it('reports key names and fixed texts only', () => {
    const secret = 'Ana\u202Esecret-value';
    const result = CreateGroupRequest.safeParse({
      events: [envelope({ payload: { name: secret, icon: secret } }), envelope()],
    });
    expect(result.success).toBe(false);
    const messages = JSON.stringify(result.error?.issues.map((i) => [i.message, i.path]));
    expect(messages).not.toContain('secret-value');
  });
});

describe('stripForbiddenChars', () => {
  it('drops hidden characters and keeps letters, accents, symbols and emoji', () => {
    expect(stripForbiddenChars('Din\u202ener\u200b at Café Rouge ✓ 🍷', false)).toBe(
      'Dinner at Café Rouge ✓ 🍷',
    );
    expect(stripForbiddenChars('a\u0000b\tc\u00ad', false)).toBe('abc');
    expect(stripForbiddenChars('a\uD800b', false)).toBe('ab');
  });

  it('keeps joiners where text needs them, and a line feed only when asked', () => {
    const family = '👩\u200d👩\u200d👧';
    const persian = 'می\u200cخواهم';
    expect(stripForbiddenChars(family, false)).toBe(family);
    expect(stripForbiddenChars(persian, false)).toBe(persian);
    expect(stripForbiddenChars('a\nb', true)).toBe('a\nb');
    expect(stripForbiddenChars('a\nb', false)).toBe('ab');
  });

  it('leaves nothing that hasForbiddenChars refuses', () => {
    for (const text of ['\u202eabc', 'x\u2060y', '\uFEFFz', 'ㅤname', 'a\u200db']) {
      const clean = stripForbiddenChars(text, false);
      expect(hasForbiddenChars(clean, false), JSON.stringify(text)).toBe(false);
    }
  });
});
