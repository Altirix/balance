import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

/** Folder of the synthetic receipt fixtures (tests/fixtures/receipts). */
export const RECEIPTS_DIR = join(
  dirname(fileURLToPath(import.meta.url)),
  '../../../../tests/fixtures/receipts',
);

/** A fixture of a model answer and what the API must make of it. */
export interface ModelFixture {
  name: string;
  /** The text that the model returned. */
  answer: string;
  /** The currency of the group. */
  baseCurrency: string;
  /** The expected draft and the codes of its warnings, or the failure reason. */
  expected: { draft: unknown; warnings: string[] } | { failure: 'bad_output' };
}

/** Reads every `*.model.txt` with its `*.expected.json`. */
export function loadModelFixtures(): ModelFixture[] {
  return readdirSync(RECEIPTS_DIR)
    .filter((f) => f.endsWith('.model.txt'))
    .sort()
    .map((file) => {
      const name = file.replace(/\.model\.txt$/, '');
      const answer = readFileSync(join(RECEIPTS_DIR, file), 'utf8');
      const expected = JSON.parse(
        readFileSync(join(RECEIPTS_DIR, `${name}.expected.json`), 'utf8'),
      ) as {
        base_currency: string;
        draft?: unknown;
        warnings?: string[];
        failure?: 'bad_output';
      };
      return {
        name,
        answer,
        baseCurrency: expected.base_currency,
        expected:
          expected.failure !== undefined
            ? { failure: expected.failure }
            : { draft: expected.draft, warnings: expected.warnings ?? [] },
      };
    });
}

/** The fixture with this name. */
export function modelFixture(name: string): ModelFixture {
  const found = loadModelFixtures().find((f) => f.name === name);
  if (found === undefined) throw new Error(`no fixture ${name}`);
  return found;
}
