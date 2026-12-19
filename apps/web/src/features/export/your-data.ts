import { inBackground } from '../../app/background';
import { useLiveQuery } from '../../db/live';
import { ViewStore } from '../../state/view-store';
import { countWaiting } from '../../sync/waiting';
import { loadJob } from '../import/job';
import type { CustomRange, RangeKey } from '../summary';
import type { SummaryRange } from '@balance/core';
import { buildBackupZip } from './backup';
import { PRINT_PATH, PRINT_QUERY } from './constants';
import { downloadBytes, downloadText } from './download';

/** The backup zip: photos fetched so far while it is made, then how many could not be had. */
type ZipProgress =
  | { readonly name: 'working'; readonly done: number; readonly total: number }
  | { readonly name: 'done'; readonly missing: number }
  | null;

export interface YourDataView {
  /** The period of the summary for print. */
  readonly key: RangeKey;
  readonly custom: CustomRange;
  /** The last download failed. */
  readonly failed: boolean;
  readonly zip: ZipProgress;
  /** The sheet on how to get a file from another app is open. */
  readonly how: boolean;
}

/** One visit of Your data: the period for print, the downloads, and the help sheet. */
export class YourData extends ViewStore<YourDataView> {
  constructor() {
    super({ key: 'all', custom: { from: '', to: '' }, failed: false, zip: null, how: false });
  }

  readonly setKey = (key: RangeKey): void => {
    this.show({ key });
  };

  readonly setCustom = (end: keyof CustomRange, value: string): void => {
    this.show({ custom: { ...this.snapshot().custom, [end]: value } });
  };

  readonly showHow = (how: boolean): void => {
    this.show({ how });
  };

  /** Makes a text file (CSV or JSON) and hands it to the browser. */
  readonly download = (make: () => string | Promise<string>, fileName: string): void => {
    this.show({ failed: false });
    inBackground(this.#download(make, fileName));
  };

  /** Makes the backup zip of the group, with its photos, and hands it to the browser. */
  readonly downloadZip = (groupId: string, fileName: string): void => {
    this.show({ failed: false, zip: { name: 'working', done: 0, total: 0 } });
    inBackground(this.#downloadZip(groupId, fileName));
  };

  async #download(make: () => string | Promise<string>, fileName: string): Promise<void> {
    try {
      downloadText(await make(), fileName);
    } catch {
      this.show({ failed: true });
    }
  }

  async #downloadZip(groupId: string, fileName: string): Promise<void> {
    try {
      const backup = await buildBackupZip(groupId, {
        onProgress: (done, total) => this.show({ zip: { name: 'working', done, total } }),
      });
      downloadBytes(backup.bytes, fileName);
      this.show({ zip: { name: 'done', missing: backup.missing } });
    } catch {
      this.show({ zip: null, failed: true });
    }
  }
}

/** The address of the summary for print over `range`. */
export function printPathFor(range: SummaryRange): string {
  const query = new URLSearchParams();
  if (range.from !== null) query.set(PRINT_QUERY.from, range.from);
  if (range.to !== null) query.set(PRINT_QUERY.to, range.to);
  return query.size > 0 ? `${PRINT_PATH}?${query}` : PRINT_PATH;
}

/**
 * What Your data says about the group on this device, live: changes that wait to be sent, and
 * whether an import did not finish (it goes on from the wizard, F13).
 */
export function useYourDataFacts(groupId: string | undefined): {
  readonly waiting: number;
  readonly unfinished: boolean;
} {
  const waiting = useLiveQuery(
    async () => (groupId === undefined ? 0 : countWaiting(groupId)),
    [groupId],
    0,
  );
  const unfinished = useLiveQuery(
    async () => (groupId === undefined ? false : (await loadJob(groupId)) !== null),
    [groupId],
    false,
  );
  return { waiting, unfinished };
}
