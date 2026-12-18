// eslint-disable-next-line no-restricted-imports -- a handed file is read once when its screen opens: the effect syncs with the hand-off below, which lives outside React (a File cannot live in the address)
import { useEffect } from 'react';
import { useLocation, useNavigate } from '../../app/router';
import { RESTORE_PATH } from '../export/constants';
import { SPLITWISE_IMPORT_PATH } from '../import/constants';
import { dataFileKind, type DataFileKind } from './kind';

/*
 * The hand-off from a file picker or a drop to the screen that reads the file. The file stays in
 * memory and the history entry carries its key. It is read once: Back to the entry, a reload or
 * "Choose another file" finds none, and the screen shows its own file picker.
 */

/** Name of the value in the history entry's state. */
const STATE_KEY = 'dataFile';

const SCREEN_OF: Record<DataFileKind, string> = {
  backup: RESTORE_PATH,
  csv: SPLITWISE_IMPORT_PATH,
};

let handed: { key: string; file: File; read: boolean } | null = null;
let count = 0;

/** Opens the restore for a backup, or the import for a CSV, with the file already chosen. */
export function useOpenDataFile(): (file: File) => void {
  const navigate = useNavigate();
  return (file) => {
    dataFileKind(file)
      .then((kind) => {
        count += 1;
        handed = { key: `file-${count}`, file, read: false };
        return navigate(SCREEN_OF[kind], { state: { [STATE_KEY]: handed.key } });
      })
      // A file that cannot even be opened leaves Your data as it is.
      .catch(() => undefined);
  };
}

/** The key the history entry carries, or null. */
function keyOf(state: unknown): unknown {
  return typeof state === 'object' && state !== null && STATE_KEY in state
    ? state[STATE_KEY]
    : null;
}

/** The file handed to this screen and not read yet, or null. */
export function useHandedFile(): File | null {
  const { state } = useLocation();
  return handed !== null && !handed.read && keyOf(state) === handed.key ? handed.file : null;
}

/**
 * Reads the handed file once, when the screen opens. Returns it while it is not read yet, so the
 * screen can start in its "checking" look.
 */
export function useOnHandedFile(onFile: (file: File) => Promise<void>): File | null {
  const file = useHandedFile();
  useEffect(() => {
    if (file === null || handed === null || handed.file !== file || handed.read) return;
    handed.read = true;
    onFile(file).catch(() => undefined);
  }, [file, onFile]);
  return file;
}
