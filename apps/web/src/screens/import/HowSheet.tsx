import { BottomSheet } from '../../components/BottomSheet';
import { useModal } from '../../components/useModal';
import { t } from '../../i18n';

/** "How to get the file": where each app exports its CSV, and what the import does with it. */
export function HowSheet({ onClose }: { onClose: () => void }) {
  const { rootRef, onKeyDown } = useModal<HTMLButtonElement>(onClose, false);
  return (
    <BottomSheet
      modal={{ rootRef, onKeyDown }}
      titleId="import-how-title"
      title={t.splitwise.file.howTitle}
      closeLabel={t.common.close}
      onClose={onClose}
    >
      <p>{t.splitwise.intro}</p>
      <p>{t.splitwise.file.how}</p>
    </BottomSheet>
  );
}
