import { account } from './en.account';
import { assign } from './en.assign';
import { billCheck } from './en.bill-check';
import { exportData } from './en.export';
import { splitwise } from './en.import';
import { members } from './en.members';
import { push } from './en.push';
import { pictures } from './en.receipt-pictures';
import { scan } from './en.scan';
import { summary } from './en.summary';

/**
 * Copy that only screens loading on first use read: it is a chunk of its own, added to `en` with
 * the first of those screens (`loadLazyCopy` in `i18n/index.ts`). A namespace goes here whole,
 * and only when no module of the start page reads it (test/i18n-start-copy.test.ts checks).
 */
export const lazyCopy = {
  account,
  assign,
  billCheck,
  exportData,
  members,
  pictures,
  push,
  scan,
  splitwise,
  summary,
};
