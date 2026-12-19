import type { ProjectionState } from '@balance/core';
import { inBackground } from '../../app/background';
import { getDeviceId } from '../../db/identity';
import { ViewStore } from '../../state/view-store';
import {
  checkBackupFile,
  fileSha256,
  refusalText,
  sendPhotos,
  type BackupPhotos,
} from './backup-file';
import {
  backupMembers,
  planReplace,
  suggestBackupChoices,
  type BackupMemberChoice,
  type ReplacePlan,
} from './replace';
import type { PreparedImport } from './restore';
import { replaceGroup } from './run-import';

/** A checked file, with what the plan needs besides the group state. */
interface CheckedBackup {
  readonly prepared: PreparedImport;
  readonly photos: BackupPhotos;
  readonly sha256: string;
  readonly deviceId: string;
}

export type RestoreIntoPhase =
  | { readonly name: 'pick' }
  | { readonly name: 'checking'; readonly handed?: boolean }
  | { readonly name: 'members' }
  | { readonly name: 'check' }
  | {
      readonly name: 'running';
      readonly sent: number;
      readonly total: number;
      readonly photos: boolean;
    }
  | {
      readonly name: 'incomplete';
      readonly refused: number;
      readonly stalled: boolean;
      readonly code: string | null;
    }
  | { readonly name: 'done'; readonly photoNote: string | null };

export interface RestoreIntoView {
  readonly phase: RestoreIntoPhase;
  readonly error: string | null;
  readonly file: CheckedBackup | null;
  readonly choices: ReadonlyMap<string, BackupMemberChoice>;
  /** The red sheet before anything is sent is open. */
  readonly confirming: boolean;
}

/** The group that the backup replaces, as the screen has it now. */
export interface RestoreIntoContext {
  readonly groupId: string;
  readonly memberId: string;
  readonly state: ProjectionState;
}

type Planned = ReturnType<typeof planReplace>;

/**
 * A restore into the group that is open (one visit of its screen): check the file, match its
 * members, plan the replace again whenever the choices or the group change, and send it.
 */
export class RestoreIntoGroup extends ViewStore<RestoreIntoView> {
  /** The latest group, set on each render; a change of it alone plans nothing until read. */
  context: RestoreIntoContext;
  // The plan that Confirm sends, kept for a retry so the same event IDs go out.
  #sent: ReplacePlan | null = null;
  #planned: { readonly key: readonly unknown[]; readonly value: Planned | null } | null = null;

  constructor(context: RestoreIntoContext, handed: boolean) {
    super({
      phase: handed ? { name: 'checking', handed: true } : { name: 'pick' },
      error: null,
      file: null,
      choices: new Map(),
      confirming: false,
    });
    this.context = context;
  }

  /** The plan for the file, the choices and the group now, or null before a file is checked. */
  planned(): Planned | null {
    const { file, choices } = this.snapshot();
    const { groupId, memberId, state } = this.context;
    const key = [file, choices, groupId, memberId, state];
    const last = this.#planned;
    if (last !== null && key.every((part, i) => Object.is(part, last.key[i]))) return last.value;
    const value =
      file === null
        ? null
        : planReplace(
            file.prepared,
            state,
            choices,
            { groupId, memberId, deviceId: file.deviceId, now: new Date() },
            file.sha256,
          );
    this.#planned = { key, value };
    return value;
  }

  /** The plan that goes out: the one sent already, else the plan now when it is good. */
  plan(): ReplacePlan | null {
    const planned = this.planned();
    return this.#sent ?? (planned?.ok === true ? planned.plan : null);
  }

  /** Checks a picked file; `handed` when it came from Your data or a drop on the app. */
  readonly pickFile = (picked: File): void => {
    inBackground(this.#check(picked, false));
  };

  /** The same for the file handed to the screen, which shows only the check until it is read. */
  readonly pickHanded = (picked: File): Promise<void> => this.#check(picked, true);

  readonly choose = (backupId: string, choice: BackupMemberChoice): void => {
    this.show({ choices: new Map(this.snapshot().choices).set(backupId, choice) });
  };

  /** From the member step to the check step. */
  readonly next = (): void => {
    this.show({ phase: { name: 'check' } });
  };

  readonly another = (): void => {
    this.show({ file: null, error: null, phase: { name: 'pick' } });
  };

  readonly confirm = (open: boolean): void => {
    this.show({ confirming: open });
  };

  /** Sends the plan (again, after a stall). */
  readonly start = (): void => {
    const plan = this.plan();
    const file = this.snapshot().file;
    this.show({ confirming: false });
    if (plan !== null && file !== null) inBackground(this.#run(plan, file.photos));
  };

  async #check(picked: File, handed: boolean): Promise<void> {
    this.show({ error: null, phase: { name: 'checking', handed } });
    try {
      const { result, photos } = await checkBackupFile(picked);
      if (!result.ok) {
        this.show({ error: refusalText(result), phase: { name: 'pick' } });
        return;
      }
      const [sha256, deviceId] = await Promise.all([fileSha256(picked), getDeviceId()]);
      this.#sent = null;
      this.show({
        choices: suggestBackupChoices(backupMembers(result), this.context.state),
        file: { prepared: result, photos, sha256, deviceId },
        phase: { name: 'members' },
      });
    } catch {
      this.show({ error: refusalText({ ok: false, code: 'invalid' }), phase: { name: 'pick' } });
    }
  }

  async #run(plan: ReplacePlan, photos: BackupPhotos): Promise<void> {
    this.#sent = plan;
    const running = (sent: number, total: number, onPhotos = false) =>
      this.show({ phase: { name: 'running', sent, total, photos: onPhotos } });
    running(0, plan.before.length + plan.batch.length + plan.after.length);
    try {
      const tally = await replaceGroup(plan, (done, all) => running(done, all));
      if (tally.refused > 0 || tally.waiting > 0) {
        const { refused, code } = tally;
        this.show({ phase: { name: 'incomplete', refused, stalled: false, code } });
        return;
      }
      const photoNote = await sendPhotos(plan, photos, (done, all) => running(done, all, true));
      this.show({ phase: { name: 'done', photoNote } });
    } catch {
      this.show({ phase: { name: 'incomplete', refused: 0, stalled: true, code: null } });
    }
  }
}
