import type { ComponentType, ReactNode } from 'react';
import { Card, FileRow, Row, Rows } from '../../components/Card';
import { MemberAvatar } from '../../components/MemberAvatar';
import { formatSigned } from '../../components/money';
import { FieldError } from '../../components/Notice';
import { t } from '../../i18n';

type RowIcon = ComponentType<{ className?: string }>;

/** A grey hint line, read out as it changes with `status`. Nothing when `children` is empty. */
export function Hint({ children, status = false }: { children: ReactNode; status?: boolean }) {
  if (children === null || children === undefined || children === false || children === '') {
    return null;
  }
  return (
    <p role={status ? 'status' : undefined} className="field__hint">
      {children}
    </p>
  );
}

/** One fact of a restore card: its mark (null keeps the slot empty), name and value. */
export type Fact = readonly [Icon: RowIcon | null, label: string, value: string | number];

/** Empty mark: keeps a row with no fitting icon in line with the rows that have one. */
function NoIcon() {
  return <span className="more__row-icon" aria-hidden="true" />;
}

/** A card of counts with a line icon each ("In the file", "Replaced in …"). */
export function FactsCard({
  id,
  title,
  facts,
}: {
  id: string;
  title: string;
  facts: readonly Fact[];
}) {
  return (
    <Card id={id} title={title}>
      <Rows>
        {facts.map(([Icon, label, value]) => (
          <Row key={label} Icon={Icon ?? NoIcon} label={label}>
            {value}
          </Row>
        ))}
      </Rows>
    </Card>
  );
}

interface BalancesAfterProps {
  title: string;
  currency: string;
  rows: readonly { memberId: string; name: string; tone: number; amount: number }[];
}

/** Balances once the restore is in: each member with their toned avatar, as on Balances. */
export function BalancesAfterCard({ title, currency, rows }: BalancesAfterProps) {
  return (
    <Card id="restore-balances" title={title}>
      <Rows label={title}>
        {rows.map((row) => (
          <Row
            key={row.memberId}
            lead={<MemberAvatar name={row.name} index={row.tone} size="row" />}
            label={row.name}
          >
            <span className="split-line__amount">{formatSigned(row.amount, currency)}</span>
          </Row>
        ))}
      </Rows>
    </Card>
  );
}

interface PickStepProps {
  /** What the restore does, under the file card. */
  intro: string;
  /** A handed file is being checked: only the progress shows until it moves on or is refused. */
  quiet?: boolean;
  checking: boolean;
  error: string | null;
  onFile: (file: File) => void;
}

/** Pick the file, with the check running and the refusal. */
export function PickStep({ intro, quiet = false, checking, error, onFile }: PickStepProps) {
  const s = t.exportData.import;
  if (quiet && checking) return <Hint status>{s.checking}</Hint>;
  return (
    <>
      <Card id="restore-file-title" title={s.fileTitle}>
        <Rows>
          <FileRow
            id="import-file"
            label={s.fileLabel}
            sub={s.fileSub}
            value={s.choose}
            accept=".zip,.json,application/zip,application/json"
            disabled={checking}
            onFile={onFile}
          />
        </Rows>
      </Card>
      <p>{intro}</p>
      <p className="notice notice--info">{s.photosNote}</p>
      <Hint status>{checking && s.checking}</Hint>
      <FieldError>{error}</FieldError>
    </>
  );
}
