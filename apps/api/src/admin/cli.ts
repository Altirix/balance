import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { ClientEvent, CreateGroupRequest, isKnownTimeZone, newId } from '@balance/schema';
import { ZodError } from 'zod';
import { hashGroupToken, newGroupToken } from '../auth/token';
import {
  ConfigError,
  loadConfig,
  loadLimits,
  loadMigrateConfig,
  parseDemoGroup,
  type LimitsConfig,
} from '../config';
import { createDbClient, type Database } from '../db/client';
import { createGroupWithEvents, EventsRejectedError, GroupExistsError } from '../db/event-store';
import { deleteGroupByOperator, finishGroupPurge } from '../db/group-delete';
import { readCurrentDemo, removeDemoGroup, resetDemoGroup } from '../demo/reset';
import { localDate } from '../routes/groups';
import { InstanceFullError, createInstanceGuard } from '../security/instance';
import { QuotaExceededError } from '../security/quota';
import { safeErrorLabel } from '../security/safe-error';
import { createObjectStorage } from '../storage/config';
import type { ObjectStorage } from '../storage/types';
import { createFoldingStateLoader } from '../sync/state-loader';
import {
  clean,
  detailLines,
  humanBytes,
  stateText,
  statsText,
  tableHeader,
  tableRow,
} from './format';
import {
  instanceStats,
  lastEvents,
  listGroups,
  showGroup,
  SORTS,
  type GroupSummary,
  type SortKey,
} from './queries';

/** Exit codes. 0 is success. */
export const EXIT = {
  ok: 0,
  /** The database or another dependency failed. */
  failed: 1,
  /** Wrong command, option, or value. */
  usage: 2,
  /** Missing or bad environment configuration. */
  config: 3,
  /** No group with this ID. */
  notFound: 4,
  /** `groups delete` without `--yes`. Nothing was changed. */
  needsConfirmation: 5,
  /** `groups create` refused by a server cap (instance full or quota). */
  refused: 6,
} as const;

/** What the tool needs from its caller. Tests pass PGlite and capture the output. */
export interface CliDeps {
  db: Database;
  limits: LimitsConfig;
  /** Opens the object storage for a delete. Rejects when it cannot be opened. */
  storage: () => Promise<ObjectStorage>;
  stdout: (text: string) => void | Promise<void>;
  stderr: (text: string) => void | Promise<void>;
  /** The `PUBLIC_BASE_URL` setting: the site address that `groups create` uses without `--base-url`. */
  baseUrl?: string;
  /** The `DEMO_GROUP` setting (D36): `demo reset` runs only when it is on. */
  demoGroup?: boolean;
  /** Clock for the dates of the demo sample data. For tests. */
  now?: () => Date;
}

export const HELP = `balance-admin: operator tool for a Balance server

Usage:
  balance-admin groups list [--sort created|activity|size|events] [--limit N]
                            [--inactive-days N] [--json]
  balance-admin groups show <id> [--events N] [--json]
  balance-admin groups create --name <name> --currency <ISO> --member <name>
                            [--member <name> ...] [--time-zone <IANA>] [--base-url <origin>]
  balance-admin groups delete <id> [--yes]
  balance-admin stats [--json]
  balance-admin demo status [--json]
  balance-admin demo reset
  balance-admin demo remove [--yes]

Reads the same settings as the API: DATABASE_URL, and LIMITS_FILE for caps and retention.
'groups create' takes the site address from PUBLIC_BASE_URL when --base-url is not given.
'groups delete' also needs the OBJECT_STORAGE_* settings. It never starts the HTTP server.

groups list   One row per group. Sorts: created (newest first), activity (longest idle first),
              size (largest event bytes first), events (most events first). Activity sorts and
              --inactive-days use the last member activity, the clock of the inactive group
              rule. LAST EVENT is the newest event of any author. MEMBERS is active/archived.
              Counts come from stored lifecycle events and ignore rollbacks.
groups show   The same fields plus member names, currencies, event counts by type, open
              import batches. It prints no expense text, amount, payment detail, or photo.
              --events N prints the last N events as stored JSON. That is member data.
groups create Makes a group and prints its join link once. This works in both group creation
              modes. The link cannot be shown again: only a hash of the group token is stored.
              --base-url is the public address of the site, the address people use in the browser.
              It is needed unless PUBLIC_BASE_URL is set, and it wins over that setting.
groups delete Deletes a group like a member delete does (tombstone, 410 for every client, files
              removed). Without --yes it prints what it would delete and exits with code 5.
stats         Totals against the instance caps, and groups created per month.
demo status   The public demo group: the switch in this environment, the current group, when
              it was made, and when the worker resets it.
demo reset    Replaces the demo group with a fresh copy of the sample data at once. Devices that
              hold the old one see "This group was deleted"; the start page opens the new one.
              Needs DEMO_GROUP=on in the environment, like the API.
demo remove   Deletes the demo group and its link, for a server that turns the demo off. Without
              --yes it prints what it would delete and exits with code 5.

This tool cannot produce a join link for an existing group. Only a hash of the token is stored.
It never prints token, grant, or PIN hashes, or the database URL.

Exit codes: 0 ok, 1 failed, 2 usage or invalid value, 3 configuration (also demo reset with
DEMO_GROUP off), 4 group not found (also no demo group), 5 confirmation needed, 6 refused by a
server cap.
`;

class UsageError extends Error {}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function positive(raw: string | undefined, name: string, min = 1): number | null {
  if (raw === undefined) return null;
  if (!/^\d{1,9}$/.test(raw) || Number(raw) < min) {
    throw new UsageError(`${name} must be an integer of at least ${min}`);
  }
  return Number(raw);
}

function groupId(raw: string | undefined): string {
  if (raw === undefined || !UUID.test(raw)) throw new UsageError('A group ID (UUID) is required');
  return raw.toLowerCase();
}

const json = (value: unknown): string => `${JSON.stringify(value, null, 2)}\n`;

function summaryPairs(g: GroupSummary): [string, string][] {
  return [
    ['id', g.id],
    ['name', g.name],
    ['state', stateText(g)],
    ['created', g.created_at],
    ['last event', g.last_event_at ?? '-'],
    ['last member activity', g.last_activity_at],
    ['members', `${g.members_active} active, ${g.members_archived} archived`],
    ['expenses', String(g.expenses)],
    ['events', String(g.events)],
    ['event bytes', `${g.event_bytes} (${humanBytes(g.event_bytes)})`],
    ['files', `${g.file_count}, ${g.file_bytes} bytes (${humanBytes(g.file_bytes)})`],
    ['PIN set', g.pin_set ? 'yes' : 'no'],
  ];
}

async function list(deps: CliDeps, args: string[]): Promise<number> {
  const { values } = parseArgs({
    args,
    options: {
      sort: { type: 'string' },
      limit: { type: 'string' },
      'inactive-days': { type: 'string' },
      json: { type: 'boolean' },
    },
    allowPositionals: false,
  });
  const sort = (values.sort ?? 'created') as SortKey;
  if (!SORTS.includes(sort)) throw new UsageError(`--sort must be one of: ${SORTS.join(', ')}`);
  const limit = positive(values.limit, '--limit');
  const inactiveDays = positive(values['inactive-days'], '--inactive-days', 0);
  const rows = listGroups(deps.db, {
    sort,
    limit,
    inactiveDays,
    retention: deps.limits.retention,
  });
  if (values.json === true) {
    // A JSON array, written as it is read, so memory holds one page.
    await deps.stdout('[');
    let first = true;
    for await (const g of rows) {
      await deps.stdout(`${first ? '\n' : ',\n'}${JSON.stringify(g)}`);
      first = false;
    }
    await deps.stdout(first ? ']\n' : '\n]\n');
    return EXIT.ok;
  }
  await deps.stdout(tableHeader());
  for await (const g of rows) await deps.stdout(tableRow(g));
  return EXIT.ok;
}

async function show(deps: CliDeps, args: string[]): Promise<number> {
  const { values, positionals } = parseArgs({
    args,
    options: { events: { type: 'string' }, json: { type: 'boolean' } },
    allowPositionals: true,
  });
  const id = groupId(positionals[0]);
  if (positionals.length > 1) throw new UsageError('Only one group ID');
  const count = positive(values.events, '--events');
  const detail = await showGroup(deps.db, id, deps.limits.retention);
  if (detail === null) {
    await deps.stderr('No group with this ID.\n');
    return EXIT.notFound;
  }
  const events =
    count === null || detail.state === 'deleted' ? null : await lastEvents(deps.db, id, count);
  if (events !== null) await deps.stderr('Warning: the events below are member data.\n');
  if (values.json === true) {
    await deps.stdout(json(events === null ? detail : { ...detail, last_events: events }));
    return EXIT.ok;
  }
  if (detail.state === 'deleted') {
    await deps.stdout(
      detailLines([
        ['id', detail.id],
        ['state', 'deleted (tombstone: only a hash of the ID is kept)'],
      ]),
    );
    return EXIT.ok;
  }
  const typeLines = Object.entries(detail.event_counts).map(
    ([t, n]) => [`  ${t}`, String(n)] as const,
  );
  await deps.stdout(
    detailLines([
      ...summaryPairs(detail),
      ['base currency', detail.base_currency],
      ['time zone', detail.time_zone],
      ['currencies used', detail.currencies.join(', ')],
      ['open import batches', String(detail.open_import_batches)],
      ['PIN grants', String(detail.pin_grants)],
      ['devices seen', String(detail.devices)],
      ['link rotated on', 'not stored'],
      ['PIN changed on', 'not stored'],
      [
        'member names',
        detail.members.map((m) => (m.archived ? `${m.name} (archived)` : m.name)).join(', '),
      ],
    ]),
  );
  await deps.stdout(`events by type\n${detailLines(typeLines)}`);
  if (events !== null) {
    await deps.stdout('last events (stored JSON, member data)\n');
    for (const e of events) await deps.stdout(`${JSON.stringify(e)}\n`);
  }
  return EXIT.ok;
}

async function stats(deps: CliDeps, args: string[]): Promise<number> {
  const { values } = parseArgs({ args, options: { json: { type: 'boolean' } } });
  const s = await instanceStats(deps.db, deps.limits.retention);
  const caps = {
    groups: deps.limits.quota.maxInstanceGroups,
    eventBytes: deps.limits.quota.maxInstanceStorageBytes,
    fileBytes: deps.limits.quota.maxInstanceAttachmentBytes,
  };
  await deps.stdout(values.json === true ? json({ ...s, caps }) : statsText(s, caps));
  return EXIT.ok;
}

async function remove(deps: CliDeps, args: string[]): Promise<number> {
  const { values, positionals } = parseArgs({
    args,
    options: { yes: { type: 'boolean' } },
    allowPositionals: true,
  });
  const id = groupId(positionals[0]);
  if (positionals.length > 1) throw new UsageError('Only one group ID');
  const detail = await showGroup(deps.db, id, deps.limits.retention);
  if (detail === null || detail.state === 'deleted') {
    await deps.stderr(
      detail === null ? 'No group with this ID.\n' : 'This group is already deleted.\n',
    );
    return EXIT.notFound;
  }
  if (values.yes !== true) {
    await deps.stdout(
      `Would delete group ${detail.id} "${clean(detail.name)}": ${detail.events} events ` +
        `(${humanBytes(detail.event_bytes)}), ${detail.file_count} files ` +
        `(${humanBytes(detail.file_bytes)}).\n` +
        'Every client gets 410 at once. The files and rows are removed. Only a tombstone stays.\n' +
        'Nothing was changed. Run again with --yes to delete.\n',
    );
    return EXIT.needsConfirmation;
  }
  const result = await deleteGroupByOperator(deps.db, id);
  if (result === 'not_found') {
    await deps.stderr('No group with this ID.\n');
    return EXIT.notFound;
  }
  const pending =
    'The group is marked deleted and gone for every client. The worker finishes the purge of ' +
    'its files and rows on its next tick.\n';
  let storage: ObjectStorage;
  try {
    storage = await deps.storage();
  } catch (err) {
    // Without the store a purge would leave files behind, so leave the purge to the worker.
    await deps.stderr(`Object storage is not available (${safeErrorLabel(err)}).\n${pending}`);
    return EXIT.ok;
  }
  try {
    await finishGroupPurge(deps.db, storage, id);
  } catch (err) {
    await deps.stderr(`The purge did not finish (${safeErrorLabel(err)}).\n${pending}`);
    return EXIT.ok;
  }
  await deps.stdout(`Deleted group ${id}.\n`);
  return EXIT.ok;
}

/** One line for each fact of the demo group, or JSON. */
async function demoStatus(deps: CliDeps, args: string[]): Promise<number> {
  const { values } = parseArgs({ args, options: { json: { type: 'boolean' } } });
  const current = await readCurrentDemo(deps.db);
  const facts = {
    demo_group: deps.demoGroup === true ? 'on' : 'off',
    reset_hours: deps.limits.demo.resetHours,
    group_id: current?.groupId ?? null,
    reset_at: current?.resetAt.toISOString() ?? null,
    next_reset_at: current?.nextResetAt.toISOString() ?? null,
    overdue: current?.due ?? false,
  };
  if (values.json === true) {
    await deps.stdout(json(facts));
    return EXIT.ok;
  }
  await deps.stdout(
    detailLines([
      ['DEMO_GROUP', `${facts.demo_group} (in this environment)`],
      ['reset every', `${facts.reset_hours} hours`],
      ['current group', facts.group_id ?? 'none (made by the first visitor or the worker)'],
      ['made', facts.reset_at ?? '-'],
      [
        'next reset',
        `${facts.next_reset_at ?? '-'}${facts.overdue ? ' (overdue: is the worker on?)' : ''}`,
      ],
    ]),
  );
  return EXIT.ok;
}

async function demoReset(deps: CliDeps, args: string[]): Promise<number> {
  parseArgs({ args, options: {} });
  if (deps.demoGroup !== true) {
    await deps.stderr(
      'DEMO_GROUP=on is not set in this environment. Turn the demo on for the API and the ' +
        'worker first. Nothing was changed.\n',
    );
    return EXIT.config;
  }
  const out = await resetDemoGroup(
    {
      db: deps.db,
      loader: createFoldingStateLoader(),
      limits: deps.limits,
      ...(deps.now === undefined ? {} : { now: deps.now }),
    },
    'now',
  );
  await deps.stdout(
    `Reset the demo group. New group ${out.demo.groupId}` +
      `${out.replaced === null ? '' : `, replaced ${out.replaced}`}.\n` +
      `Next reset: ${out.demo.nextResetAt.toISOString()}.\n`,
  );
  if (out.purgeFailures > 0) {
    await deps.stderr(
      'The old demo group is gone for every client, but its purge did not finish. The next ' +
        'reset or the worker finishes it.\n',
    );
  }
  return EXIT.ok;
}

async function demoRemove(deps: CliDeps, args: string[]): Promise<number> {
  const { values } = parseArgs({ args, options: { yes: { type: 'boolean' } } });
  const current = await readCurrentDemo(deps.db);
  if (current === null) {
    await deps.stderr('There is no demo group.\n');
    return EXIT.notFound;
  }
  if (values.yes !== true) {
    await deps.stdout(
      `Would delete the demo group ${current.groupId} and its link. Every client gets 410 at ` +
        'once. While DEMO_GROUP=on, the next visitor or worker tick makes a new one.\n' +
        'Nothing was changed. Run again with --yes to delete.\n',
    );
    return EXIT.needsConfirmation;
  }
  const removed = await removeDemoGroup(deps.db);
  await deps.stdout(
    removed === null ? 'There was no demo group.\n' : `Deleted the demo group ${removed}.\n`,
  );
  return EXIT.ok;
}

const OPERATOR_DEVICE_ID = 'operator-cli';

/** Builds the first events like the web app does: `group.created`, then one `member.added` each. */
function buildCreateEvents(input: {
  name: string;
  currency: string;
  timeZone: string;
  members: readonly string[];
  now: Date;
}): ClientEvent[] {
  const groupId = newId();
  const creatorId = newId();
  const base = (entityId: string) => ({
    id: newId(),
    group_id: groupId,
    entity_id: entityId,
    base_version: 0,
    author_kind: 'member' as const,
    author_member_id: creatorId,
    device_id: OPERATOR_DEVICE_ID,
    batch_id: null,
    client_ts: input.now.toISOString(),
    schema_version: 1,
  });
  const joinDate = localDate(input.timeZone, input.now);
  return [
    ClientEvent.parse({
      ...base(groupId),
      type: 'group.created',
      entity_type: 'group',
      payload: { name: input.name, base_currency: input.currency, time_zone: input.timeZone },
    }),
    ...input.members.map((name, i) =>
      ClientEvent.parse({
        ...base(i === 0 ? creatorId : newId()),
        type: 'member.added',
        entity_type: 'member',
        payload: {
          name,
          periods: [{ join_date: joinDate, leave_date: null }],
          payment_handles: [],
        },
      }),
    ),
  ];
}

/** The origin of `--base-url`: an http or https address with no path. */
function siteOrigin(baseUrl: string): string {
  try {
    const url = new URL(baseUrl);
    if (['http:', 'https:'].includes(url.protocol) && url.pathname === '/' && url.search === '') {
      return url.origin;
    }
  } catch {
    // Not a URL: the same answer as a wrong shape.
  }
  throw new UsageError(
    '--base-url (or PUBLIC_BASE_URL) must be an http or https address with no path',
  );
}

/** The first events of a new group, checked like the public route checks them. */
function checkedCreateEvents(input: Parameters<typeof buildCreateEvents>[0]): ClientEvent[] {
  try {
    const events = buildCreateEvents(input);
    // The same request check as the public route.
    const parsed = CreateGroupRequest.safeParse({ events });
    if (!parsed.success) throw parsed.error;
    return events;
  } catch (err) {
    if (err instanceof ZodError) {
      const lines = err.issues.map((i) => `  ${i.path.join('.') || 'value'}: ${i.message}`);
      throw new UsageError(`Invalid group:\n${lines.join('\n')}`);
    }
    throw err;
  }
}

/** Prints why the server refused to store the new group and gives the exit code. */
async function createRefusedExit(deps: CliDeps, err: unknown): Promise<number> {
  if (err instanceof InstanceFullError || err instanceof QuotaExceededError) {
    await deps.stderr('Refused: the server is at one of its caps. No group was made.\n');
    return EXIT.refused;
  }
  if (err instanceof EventsRejectedError) {
    await deps.stderr('Refused: the first events were not accepted. No group was made.\n');
    return EXIT.usage;
  }
  if (err instanceof GroupExistsError) {
    await deps.stderr('Refused: the group could not be stored. Try again.\n');
    return EXIT.failed;
  }
  throw err;
}

async function create(deps: CliDeps, args: string[]): Promise<number> {
  const { values } = parseArgs({
    args,
    options: {
      name: { type: 'string' },
      currency: { type: 'string' },
      member: { type: 'string', multiple: true },
      'time-zone': { type: 'string' },
      'base-url': { type: 'string' },
    },
    allowPositionals: false,
  });
  if (values.name === undefined) throw new UsageError('--name is required');
  if (values.currency === undefined) throw new UsageError('--currency is required');
  if (values.member === undefined || values.member.length === 0) {
    throw new UsageError('--member is required: the first member is the creator');
  }
  const baseUrl = values['base-url'] ?? deps.baseUrl;
  if (baseUrl === undefined || baseUrl === '') {
    throw new UsageError(
      '--base-url is required, the public address of the site (or set PUBLIC_BASE_URL)',
    );
  }
  const origin = siteOrigin(baseUrl);
  if (!isKnownTimeZone(values['time-zone'] ?? 'UTC')) {
    throw new UsageError('Invalid group:\n  time_zone: Unknown time zone');
  }
  const events = checkedCreateEvents({
    name: values.name.trim(),
    currency: values.currency.trim().toUpperCase(),
    timeZone: values['time-zone'] ?? 'UTC',
    members: values.member.map((m) => m.trim()),
    now: new Date(),
  });
  const [event, creator, ...others] = events;
  if (event === undefined || creator === undefined) throw new UsageError('Invalid group');
  const token = newGroupToken();
  try {
    await createGroupWithEvents(
      deps.db,
      {
        tokenHash: hashGroupToken(token),
        event,
        followUp: [creator, ...others],
        device: {
          deviceId: OPERATOR_DEVICE_ID,
          memberId: creator.entity_id,
          date: localDate(values['time-zone'] ?? 'UTC'),
        },
      },
      {
        loader: createFoldingStateLoader(),
        quota: deps.limits.quota,
        instance: createInstanceGuard({ quota: deps.limits.quota }),
      },
    );
  } catch (err) {
    return createRefusedExit(deps, err);
  }
  const fragment = new URLSearchParams({ t: token, g: event.group_id }).toString();
  await deps.stdout(
    `Created group ${event.group_id}.\n` +
      'Join link (shown once; only a hash of the token is stored, so it cannot be shown again):\n' +
      `${origin}/g#${fragment}\n`,
  );
  return EXIT.ok;
}

type Command = (deps: CliDeps, args: string[]) => Promise<number>;

/** The subcommands of `groups` and `demo`. */
const SUBCOMMANDS: ReadonlyMap<string, ReadonlyMap<string, Command>> = new Map([
  [
    'groups',
    new Map<string, Command>([
      ['list', list],
      ['show', show],
      ['create', create],
      ['delete', remove],
    ]),
  ],
  [
    'demo',
    new Map<string, Command>([
      ['status', demoStatus],
      ['reset', demoReset],
      ['remove', demoRemove],
    ]),
  ],
]);

/** True when the command line asks for the help text. */
function wantsHelp(argv: readonly string[]): boolean {
  const first = argv[0];
  return first === undefined || first === 'help' || argv.includes('--help') || argv.includes('-h');
}

/** Prints a failed command's error and gives its exit code. */
async function failedExit(deps: CliDeps, err: unknown): Promise<number> {
  // parseArgs errors name the option, never a value.
  const parseError =
    err instanceof TypeError && 'code' in err && String(err.code).startsWith('ERR_PARSE_ARGS');
  if (err instanceof UsageError || parseError) {
    await deps.stderr(`${(err as Error).message}\n`);
    return EXIT.usage;
  }
  // The class name and SQLSTATE only: database messages can hold SQL and values.
  await deps.stderr(`Failed: ${safeErrorLabel(err)}\n`);
  return EXIT.failed;
}

/** Runs one command and returns its exit code. Prints only through `deps`. */
export async function runCli(argv: readonly string[], deps: CliDeps): Promise<number> {
  const [first, second, ...rest] = argv;
  try {
    if (wantsHelp(argv)) {
      await deps.stdout(HELP);
      return EXIT.ok;
    }
    if (first === 'stats') return await stats(deps, argv.slice(1));
    const command =
      first === undefined || second === undefined ? undefined : SUBCOMMANDS.get(first)?.get(second);
    if (command === undefined) throw new UsageError('Unknown command. Run balance-admin --help');
    return await command(deps, rest);
  } catch (err) {
    return failedExit(deps, err);
  }
}

function write(stream: NodeJS.WriteStream): (text: string) => Promise<void> {
  return (text) =>
    new Promise((resolve) => {
      if (stream.write(text)) resolve();
      else stream.once('drain', resolve);
    });
}

async function main(): Promise<number> {
  const argv = process.argv.slice(2);
  const stdout = write(process.stdout);
  const stderr = write(process.stderr);
  if (wantsHelp(argv)) {
    await stdout(HELP);
    return EXIT.ok;
  }
  let config;
  let limits: LimitsConfig;
  let demoGroup: boolean;
  try {
    config = loadMigrateConfig();
    limits = loadLimits(process.env.LIMITS_FILE?.trim() || 'config/limits.json');
    const issues: string[] = [];
    demoGroup = parseDemoGroup((key) => process.env[key]?.trim() || undefined, issues);
    if (issues.length > 0) throw new ConfigError(issues);
  } catch (err) {
    if (err instanceof ConfigError) {
      await stderr(`${err.message}\n`);
      return EXIT.config;
    }
    throw err;
  }
  // One short-lived connection.
  const client = createDbClient(config, 1);
  try {
    return await runCli(argv, {
      db: client.db,
      limits,
      storage: async () => createObjectStorage(loadConfig().objectStorage),
      stdout,
      stderr,
      demoGroup,
      ...(process.env.PUBLIC_BASE_URL ? { baseUrl: process.env.PUBLIC_BASE_URL } : {}),
    });
  } finally {
    await client.close();
  }
}

const entry = process.argv[1];
if (entry !== undefined && import.meta.url === pathToFileURL(entry).href) {
  main().then(
    (code) => process.exit(code),
    (err: unknown) => {
      console.error(`Failed: ${safeErrorLabel(err)}`);
      process.exit(EXIT.failed);
    },
  );
}
