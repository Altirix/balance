// eslint-disable-next-line no-restricted-imports -- the drop listeners sit on the window, outside React
import { useEffect } from 'react';
import { useLocation } from '../../app/router';
import { ReceiptIcon, UploadIcon } from '../../components/icons';
import { useGroupSession } from '../../group/session';
import { createStore } from '../../state/store';
import { t } from '../../i18n';
import { isReceiptFile, useOpenDataFile, useOpenReceiptFiles, useTakesReceipts } from './open';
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

/** What a drop does on a screen: restore or import on More's pages, scan on Expenses and Balances. */
type DropKind = 'data' | 'receipt';

/** The person's pick: data files only on More's pages; receipts on the Balances and Expenses tabs. */
function dropKindOf(pathname: string): DropKind | null {
  // matchPath has no wildcard: More's pages are /more and anything under it.
  if (pathname === '/more' || pathname.startsWith('/more/')) return 'data';
  if (pathname === '/group' || pathname === '/expenses') return 'receipt';
  return null;
}

/**
 * A file dropped on More's pages opens the restore (a Balance backup) or the import (a CSV of
 * Splitwise or Settle Up), the same as the rows of Group data. Photos or PDFs dropped on Balances
 * or Expenses, or pasted there, open the receipt scan with them, and on the start of a scan they are
 * read at once. While files are dragged over such a screen a veil
 * says what the drop does. Other screens take no drops.
 */
export function DropFiles({ enabled }: { enabled: boolean }) {
  const session = useGroupSession();
  const taken = useTakesReceipts();
  const onScreen = dropKindOf(useLocation().pathname);
  const kind = taken ? 'receipt' : onScreen;
  // Other group screens still listen, so a stray drop does not open the file in place of the app.
  return enabled && session.status === 'ready' ? <DropListener kind={kind} /> : null;
}

function DropListener({ kind }: { kind: DropKind | null }) {
  const openFile = useOpenDataFile();
  const openReceipts = useOpenReceiptFiles();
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
      if (event.dataTransfer !== null)
        event.dataTransfer.dropEffect = kind === null ? 'none' : 'copy';
    };
    const read = (files: File[]) => {
      const receipts = files.filter(isReceiptFile);
      if (receipts.length > 0) openReceipts(receipts);
      return receipts.length > 0;
    };
    const paste = (event: ClipboardEvent) => {
      // Text goes where the cursor is; only a picture or a PDF is a receipt.
      if (kind === 'receipt' && read([...(event.clipboardData?.files ?? [])]))
        event.preventDefault();
    };
    const drop = (event: DragEvent) => {
      depth = 0;
      overStore.set(false);
      if (!carriesFiles(event) || onFileInput(event)) return;
      event.preventDefault();
      const files = [...(event.dataTransfer?.files ?? [])];
      if (kind === null) return;
      if (kind === 'receipt') {
        read(files);
        return;
      }
      const [file] = files;
      if (file !== undefined) openFile(file);
    };
    window.addEventListener('dragenter', enter);
    window.addEventListener('dragleave', leave);
    window.addEventListener('dragover', overWindow);
    window.addEventListener('drop', drop);
    window.addEventListener('paste', paste);
    return () => {
      window.removeEventListener('dragenter', enter);
      window.removeEventListener('dragleave', leave);
      window.removeEventListener('dragover', overWindow);
      window.removeEventListener('drop', drop);
      window.removeEventListener('paste', paste);
    };
  }, [kind, openFile, openReceipts]);

  if (!over || kind === null) return null;
  return (
    <div className="drop-files" role="status">
      <div className="drop-files__card">
        {kind === 'receipt' ? (
          <ReceiptIcon className="icon drop-files__icon" />
        ) : (
          <UploadIcon className="icon drop-files__icon" />
        )}
        <p>{kind === 'receipt' ? t.app.dropReceipt : t.app.dropFile}</p>
      </div>
    </div>
  );
}
