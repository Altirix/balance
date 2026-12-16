import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { z } from 'zod/mini';
import * as schemas from '../src/index';

/**
 * Privacy guard (F12, D01, 06 Privacy section 1): no event or API schema has a field named like an
 * email, a phone number, or an address. The word list is in tools/ci/privacy-guards.config.json.
 */
const config = JSON.parse(
  readFileSync(
    new URL('../../../tools/ci/privacy-guards.config.json', import.meta.url).pathname,
    'utf8',
  ),
) as { forbiddenFieldWords: { words: string[] } };
const FORBIDDEN = new Set(config.forbiddenFieldWords.words);

/** Words of a field name, split at underscores, hyphens, dots, and capital letters. */
function words(name: string): string[] {
  return name
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .split(/[\s_.-]+/)
    .map((w) => w.toLowerCase())
    .filter((w) => w !== '');
}

/** Every object field name that a schema can hold, found through its JSON Schema form. */
function fieldNames(schema: z.ZodMiniType): Set<string> {
  const json = z.toJSONSchema(schema, {
    unrepresentable: 'any',
    io: 'input',
    cycles: 'ref',
    reused: 'inline',
  });
  const names = new Set<string>();
  const walk = (node: unknown): void => {
    if (Array.isArray(node)) {
      node.forEach(walk);
    } else if (typeof node === 'object' && node !== null) {
      const record = node as Record<string, unknown>;
      const props = record['properties'];
      if (typeof props === 'object' && props !== null) {
        for (const name of Object.keys(props)) names.add(name);
      }
      Object.values(record).forEach(walk);
    }
  };
  walk(json);
  return names;
}

/** Field names that contain a forbidden word. */
function forbiddenFields(names: Iterable<string>): string[] {
  return [...names].filter((n) => words(n).some((w) => FORBIDDEN.has(w)));
}

describe('schema privacy: no email, phone, or address field', () => {
  const exported: [string, z.ZodMiniType][] = [];
  for (const [name, value] of Object.entries(schemas)) {
    if (value instanceof z.ZodMiniType) exported.push([name, value]);
  }

  it('reads every exported schema, so the check cannot pass on nothing', () => {
    expect(exported.length).toBeGreaterThan(100);
    const all = new Set<string>();
    for (const [, schema] of exported) for (const n of fieldNames(schema)) all.add(n);
    expect(all.size).toBeGreaterThan(100);
    for (const known of ['payer_member_id', 'currency', 'attachment_id', 'payment_handles']) {
      expect(all.has(known)).toBe(true);
    }
  });

  it('has no forbidden field name in any exported event or API schema', () => {
    const bad: string[] = [];
    for (const [name, schema] of exported) {
      for (const field of forbiddenFields(fieldNames(schema))) bad.push(`${name}.${field}`);
    }
    expect(bad).toEqual([]);
  });

  it('catches a forbidden word in a plain, snake case, and camel case name', () => {
    const probe = z.strictObject({
      email: z.string(),
      owner_phone_number: z.string(),
      homeAddress: z.string(),
      nested: z.array(z.strictObject({ 'billing-email': z.string() })),
      fine: z.string(),
    });
    expect(forbiddenFields(fieldNames(probe)).sort()).toEqual([
      'billing-email',
      'email',
      'homeAddress',
      'owner_phone_number',
    ]);
  });

  it('does not flag names that only contain the letters of a word', () => {
    expect(forbiddenFields(['detail', 'ip_hash', 'payment_handles', 'telescope_id'])).toEqual([]);
  });
});
