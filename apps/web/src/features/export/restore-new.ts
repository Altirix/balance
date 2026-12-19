import { GROUP_CREATION_CLOSED_CODE, newId } from '@balance/schema';
import { inBackground } from '../../app/background';
import { buildGroupLink } from '../../group/link';
import { newGroupToken } from '../../group/token';
import { ViewStore } from '../../state/view-store';
import { markGroupCreationClosed } from '../instance';
import { checkBackupFile, refusalText, sendPhotos, type BackupPhotos } from './backup-file';
import { planImport, type ImportPlan } from './plan';
import type { PreparedImport } from './restore';
import { ImportError, runImport } from './run-import';

/** Progress of a restore: the history, then the photos of a zip. */
interface NewGroupRunning {
  readonly sent: number;
  readonly total: number;
  readonly creating: boolean;
  readonly photos: boolean;
}

export type NewGroupPhase =
  | { readonly name: 'pick' }
  | { readonly name: 'checking' }
  | { readonly name: 'preview'; readonly prepared: PreparedImport }
  | ({ readonly name: 'running'; readonly prepared: PreparedImport } & NewGroupRunning)
  | {
      readonly name: 'incomplete';
      readonly prepared: PreparedImport;
      readonly refused: number;
      readonly stalled: boolean;
      readonly code: string | null;
    }
  | { readonly name: 'create-failed'; readonly prepared: PreparedImport }
  | {
      readonly name: 'done';
      readonly groupName: string;
      readonly link: string;
      readonly photoNote: string | null;
    };

export interface NewGroupView {
  readonly phase: NewGroupPhase;
  readonly error: string | null;
  readonly photos: BackupPhotos;
}

/**
 * A restore into a NEW group (one visit of the restore screen): check the picked file, then make
 * the group from it with a new ID and a new token made on this device.
 */
export class NewGroupRestore extends ViewStore<NewGroupView> {
  // One plan and token for a whole import, so a retry sends the same event IDs.
  #attempt: { prepared: PreparedImport; plan: ImportPlan; token: string } | null = null;

  constructor() {
    super({ phase: { name: 'pick' }, error: null, photos: null });
  }

  /** Checks a picked file and shows what it holds, or why it is refused. */
  readonly pickFile = (file: File): void => {
    inBackground(this.#check(file));
  };

  /** Back to the file pick. */
  readonly cancel = (): void => {
    this.show({ phase: { name: 'pick' } });
  };

  /** Makes the group, or tries again with the same plan and token. */
  readonly start = (prepared: PreparedImport): void => {
    inBackground(this.#run(prepared));
  };

  async #check(file: File): Promise<void> {
    this.show({ error: null, phase: { name: 'checking' } });
    try {
      const { result, photos } = await checkBackupFile(file);
      if (!result.ok) {
        this.show({ error: refusalText(result), phase: { name: 'pick' } });
        return;
      }
      this.#attempt = null;
      this.show({ photos, phase: { name: 'preview', prepared: result } });
    } catch {
      this.show({ error: refusalText({ ok: false, code: 'invalid' }), phase: { name: 'pick' } });
    }
  }

  #attemptFor(prepared: PreparedImport) {
    if (this.#attempt?.prepared !== prepared) {
      this.#attempt = { prepared, plan: planImport(prepared, newId()), token: newGroupToken() };
    }
    return this.#attempt;
  }

  async #run(prepared: PreparedImport): Promise<void> {
    const { plan, token } = this.#attemptFor(prepared);
    const total = plan.replay.length;
    const running = (step: NewGroupRunning) =>
      this.show({ phase: { name: 'running', prepared, ...step } });
    running({ sent: 0, total, creating: true, photos: false });
    try {
      const outcome = await runImport(plan, token, (sent) =>
        running({ sent, total, creating: false, photos: false }),
      );
      if (outcome.refused > 0 || outcome.waiting > 0) {
        const { refused, code } = outcome;
        this.show({ phase: { name: 'incomplete', prepared, refused, stalled: false, code } });
        return;
      }
      const photoNote = await sendPhotos(plan, this.snapshot().photos, (sent, all) =>
        running({ sent, total: all, creating: false, photos: true }),
      );
      const link = buildGroupLink(plan.groupId, token);
      const groupName = prepared.preview.groupName;
      this.show({ phase: { name: 'done', groupName, link, photoNote } });
    } catch (caught) {
      this.show({ phase: failedPhase(caught, prepared) });
    }
  }
}

/** Where a failed run stops: the group was not made, or its history did not all go out. */
function failedPhase(caught: unknown, prepared: PreparedImport): NewGroupPhase {
  if (caught instanceof ImportError && caught.stage === 'create') {
    // A stale answer: the server closed group creation. The screen then shows the notice.
    if (caught.code === GROUP_CREATION_CLOSED_CODE) markGroupCreationClosed();
    return { name: 'create-failed', prepared };
  }
  return { name: 'incomplete', prepared, refused: 0, stalled: true, code: null };
}
