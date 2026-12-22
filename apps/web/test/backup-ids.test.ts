import { ClientEvent, newId, UuidV7 } from '@balance/schema';
import { expect, it } from 'vitest';
import { z } from 'zod/mini';
import { mapIds } from '../src/features/import';

/**
 * A restored backup is a group of its own, so every ID in it is new. An ID left behind points at
 * nothing: an Undo then skips what it names, with no message. The event schemas say which fields
 * hold an ID, so a new field is covered with nothing to add.
 */

type Json = Record<string, unknown>;
const isJson = (value: unknown): value is Json => typeof value === 'object' && value !== null;
const jsonOf = (schema: z.core.$ZodType) =>
  z.toJSONSchema(schema, { unrepresentable: 'any', io: 'input' });

const ID_PATTERN = jsonOf(UuidV7).pattern;

/** The fields of a JSON schema that hold an ID (`[]` after the name for a list of them). */
function idFieldsOf(schema: unknown): string[] {
  if (!isJson(schema)) return [];
  const own = Object.entries(isJson(schema.properties) ? schema.properties : {}).flatMap(
    ([name, field]) => {
      const choices = isJson(field) && Array.isArray(field.anyOf) ? field.anyOf : [field];
      return choices.flatMap((choice: unknown) => {
        if (!isJson(choice)) return [];
        if (choice.pattern === ID_PATTERN) return [name];
        return isJson(choice.items) && choice.items.pattern === ID_PATTERN ? [`${name}[]`] : [];
      });
    },
  );
  return [...own, ...Object.values(schema).flatMap(idFieldsOf)];
}

it('gives every ID of every event type a new one', () => {
  const old = newId();
  const fields = [...new Set(idFieldsOf(jsonOf(ClientEvent)))].sort();

  const kept = fields.filter((field) => {
    const name = field.replace('[]', '');
    const event = { [name]: field === name ? old : [old] };
    return JSON.stringify(mapIds(event, () => 'new')).includes(old);
  });

  expect(fields).toContain('entity_id');
  expect(kept).toEqual([]);
});
