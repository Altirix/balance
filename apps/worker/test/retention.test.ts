import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { eq, sql } from 'drizzle-orm';
import {
  createApp,
} from '@balance/api';
import {
  DEFAULT_LIMITS_FOR_TESTS,
} from './retention-helpers';
import {
  deletedGroups,
  groups,
  hashGroupId,
  markGroupDeleted,
  recurringBills,
  StorageError,
  type Database,
  type ObjectStorage,
} from '@balance/api/store';
import { silentLog } from '../src/log';
import { createRetentionJob, type RetentionSettings } from '../src/retention/job';
import {
  createBill,
  memberEvent,
  openTestDb,
  postedExpenses,
  push,
  seedGroup,
  tickAt,
  tickDeps,
  type TestDb,
  type TestGroup,
} from './helpers';

void createApp;
void DEFAULT_LIMITS_FOR_TESTS;
