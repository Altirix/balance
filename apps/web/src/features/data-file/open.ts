// eslint-disable-next-line no-restricted-imports -- a handed file is read once when its screen opens: the effect syncs with the hand-off below, which lives outside React (a File cannot live in the address)
import { useEffect } from 'react';
import { useLocation, useNavigate } from '../../app/router';
import { RESTORE_PATH } from '../export/constants';
import { SPLITWISE_IMPORT_PATH } from '../import/constants';
import { SCAN_ROUTE } from '../scan/constants';
import { dataFileKind, type DataFileKind } from './kind';

/*
 * The hand-off from a file picker or a drop (a backup, a CSV, or receipt photos) to the screen that reads the file. The file stays in
 * memory and the history entry carries its key. It is read once: Back to the entry, a reload or
 * "Choose another file" finds none, and the screen shows its own file picker.
 */

/** Name of the value in the history entry's state. */
const STATE_KEY = 'dataFile';

const SCREEN_OF: Record<DataFileKind, string> = {
  backup: RESTORE_PATH,
  csv: SPLITWISE_IMPORT_PATH,
};

let handed: { key: string; files: File[]; read: boolean } | null = null;
let count = 0;

/** Keeps the files for the screen at `path`, and opens it. */
function handTo(navigate: ReturnType<typeof useNavigate>, path: string, files: File[]) {
  count += 1;
  handed = { key: `file-${count}`, files, read: false };
  return navigate(path, { state: { [STATE_KEY]: handed.key } });
}

/** Opens the restore for a backup, or the import for a CSV, with the file already chosen. */
export function useOpenDataFile(): (file: File) => void {
  const navigate = useNavigate();
  return (file) => {
    dataFileKind(file)
      .then((kind) => handTo(navigate, SCREEN_OF[kind], [file]))
      // A file that cannot even be opened leaves Your data as it is.
      .catch(() => undefined);
  };
}

/** True for a file the receipt scan reads: a photo or a PDF. */
export const isReceiptFile = (file: File) =>
  file.type.startsWith('image/') || file.type === 'application/pdf';

/** Opens the receipt scan with these photos or PDFs already picked. */
export function useOpenReceiptFiles(): (files: File[]) => void {
  const navigate = useNavigate();
  return (files) => {
    handTo(navigate, SCAN_ROUTE, files).catch(() => undefined);
  };
}

/** The key the history entry carries, or null. */
function keyOf(state: unknown): unknown {
  return typeof state === 'object' && state !== null && STATE_KEY in state
    ? state[STATE_KEY]
    : null;
}

/** The files handed to this screen and not read yet, or null. */
function useHandedFiles(): File[] | null {
  const { state } = useLocation();
  return handed !== null && !handed.read && keyOf(state) === handed.key ? handed.files : null;
}

/** The first file handed to this screen and not read yet, or null. */
export function useHandedFile(): File | null {
  return useHandedFiles()?.[0] ?? null;
}

/**
 * Reads the handed files once, when the screen opens. Returns them while they are not read yet,
 * so the screen can start in its "checking" look.
 */
export function useOnHandedFiles(onFiles: (files: File[]) => Promise<void>): File[] | null {
  const files = useHandedFiles();
  useEffect(() => {
    if (files === null || handed === null || handed.files !== files || handed.read) return;
    handed.read = true;
    onFiles(files).catch(() => undefined);
  }, [files, onFiles]);
  return files;
}

/** The same for a screen that reads one file. */
export function useOnHandedFile(onFile: (file: File) => Promise<void>): File | null {
  const files = useOnHandedFiles(async (all) => {
    const [first] = all;
    if (first !== undefined) await onFile(first);
  });
  return files?.[0] ?? null;
}
