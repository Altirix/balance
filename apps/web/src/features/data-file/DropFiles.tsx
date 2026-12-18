// eslint-disable-next-line no-restricted-imports -- the drop listeners sit on the window, outside React
import { useEffect } from 'react';
import { UploadIcon } from '../../components/icons';
import { useGroupSession } from '../../group/session';
import { createStore } from '../../state/create-store';
import { t } from '../../i18n';
import { useOpenDataFile } from './open';
import '../../styles/drop-files.css';

/** True when a drag carries files (not text or a link dragged inside the page). */
const carriesFiles = (event: DragEvent) => event.dataTransfer?.types.includes('Files') === true;

/** A file input takes its own drops (photo pickers). */
const onFileInput = (event: DragEvent) =>
  event.target instanceof HTMLInputElement && event.target.type === 'file';

/** A file is dragged over the window. */
const overStore = createStore(false);
/** dragenter and dragleave fire for every element crossed: they are counted to know when it left. */
let depth = 0;

/**
 * A file dropped anywhere on a group's screens opens the restore (a Balance backup) or the import
 * (a CSV of Splitwise or Settle Up), the same as the rows of Your data. While a file is dragged
 * over the window a veil says so.
 */
export function DropFiles({ enabled }: { enabled: boolean }) {
  const session = useGroupSession();
  const on = enabled && session.status === 'ready';
  return on ? <DropListener /> : null;
}

function DropListener() {
  const openFile = useOpenDataFile();
  const over = overStore.use();

  useEffect(() => {
    const enter = (event: DragEvent) => {
      if (!carriesFiles(event)) return;
      depth += 1;
      overStore.set(true);
    };
    const leave = (event: DragEvent) => {
      if (!carriesFiles(event)) return;
      depth = Math.max(0, depth - 1);
      if (depth === 0) overStore.set(false);
    };
    const overWindow = (event: DragEvent) => {
      if (!carriesFiles(event) || onFileInput(event)) return;
      // Without this the browser opens the file in place of the app.
      event.preventDefault();
      if (event.dataTransfer !== null) event.dataTransfer.dropEffect = 'copy';
    };
    const drop = (event: DragEvent) => {
      depth = 0;
      overStore.set(false);
      if (!carriesFiles(event) || onFileInput(event)) return;
      event.preventDefault();
      const file = event.dataTransfer?.files[0];
      if (file !== undefined) openFile(file);
    };
    window.addEventListener('dragenter', enter);
    window.addEventListener('dragleave', leave);
    window.addEventListener('dragover', overWindow);
    window.addEventListener('drop', drop);
    return () => {
      window.removeEventListener('dragenter', enter);
      window.removeEventListener('dragleave', leave);
      window.removeEventListener('dragover', overWindow);
      window.removeEventListener('drop', drop);
    };
  }, [openFile]);

  if (!over) return null;
  return (
    <div className="drop-files" role="status">
      <div className="drop-files__card">
        <UploadIcon className="icon drop-files__icon" />
        <p>{t.app.dropFile}</p>
      </div>
    </div>
  );
}
