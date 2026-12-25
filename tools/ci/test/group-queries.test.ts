import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { REPO_ROOT } from '../src/config';
import { groupQueriesOf, groupTablesOf } from '../src/group-queries';

/** Queries that look past one group on purpose, by function and table, with the reason. */
const ACROSS_GROUPS: Record<string, string> = {
  'finishDueResets memberResets': 'the worker looks for the due resets of every group',
  'instanceStats attachmentObjects': 'the operator sees totals of the whole server',
  'createInstanceGuard attachmentObjects': 'the storage limit of the whole server',
  'deleteAccount memberLinks': 'an account that is deleted leaves all its groups',
  'appendInTransaction events': 'event IDs are unique across the server, so a taken one is refused',
  'removeDemoGroup demoGroup': 'the table holds one row',
  'deliverGroups pushSubscriptions': 'deletes a row by the ID it read from the group',
  'remindedToday pushSubscriptions': 'one device gets one automatic reminder a day over its groups',
};

const SCHEMA = `export const events = pgTable('events', { id: uuid('id'), groupId: groupRef() });
  export const accounts = pgTable('accounts', { id: uuid('id') });`;
const TABLES = groupTablesOf('schema.ts', SCHEMA);

const unscoped = (code: string) =>
  groupQueriesOf('job.ts', code, TABLES).filter((query) => !query.scoped);

describe('groupTablesOf', () => {
  it('finds the tables with a group column', () => {
    expect([...TABLES]).toEqual([['events', 'events']]);
  });
});

describe('groupQueriesOf', () => {
  it.each([
    ['a lookup by an ID alone', 'db.select().from(events).where(eq(events.id, id));'],
    ['a query with no condition', 'db.select().from(events);'],
    ['a group that is only read', 'db.select({ g: events.groupId }).from(events);'],
    ['a value that is a group ID', 'db.delete(events).where(eq(events.id, bill.groupId));'],
    ['SQL text', 'sql`select 1 from events where id = ${id}`;'],
  ])('finds %s', (_what, query) => {
    expect(unscoped(`function posted() { ${query} }`)).toEqual([
      { file: 'job.ts', within: 'posted', table: 'events', scoped: false },
    ]);
  });

  it.each([
    ['a condition', 'db.select().from(events).where(eq(events.groupId, id)).limit(1);'],
    [
      'a condition with a name',
      'const ofGroup = eq(events.groupId, id); db.delete(events).where(and(ofGroup, old));',
    ],
    ['SQL text', 'sql`update ${events} set a = 1 where ${events.groupId} = ${id}`;'],
    ['a table of no group', 'db.select().from(accounts).where(eq(accounts.id, id));'],
  ])('accepts %s', (_what, query) => {
    expect(unscoped(`function posted() { ${query} }`)).toEqual([]);
  });
});

describe('the server', () => {
  it('narrows every query on the rows of a group to that group', () => {
    const files = execFileSync('git', ['ls-files', 'apps/api/src', 'apps/worker/src'], {
      cwd: REPO_ROOT,
      encoding: 'utf8',
    })
      .split('\n')
      .filter((file) => file.endsWith('.ts'))
      .map((file) => [file, readFileSync(resolve(REPO_ROOT, file), 'utf8')] as const);
    const tables = new Map(files.flatMap(([file, text]) => [...groupTablesOf(file, text)]));

    const across = files
      .flatMap(([file, text]) => groupQueriesOf(file, text, tables))
      .filter((query) => !query.scoped)
      .map((query) => `${query.within} ${query.table}`);

    expect([...new Set(across)].sort()).toEqual(Object.keys(ACROSS_GROUPS).sort());
  });
});
