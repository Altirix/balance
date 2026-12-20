import { useRef, useState, type ReactNode } from 'react';
import { AddRow, Card } from '../../components/Card';
import { ConfirmSheet } from '../../components/ConfirmSheet';
import { TrashIcon } from '../../components/icons';
import { t } from '../../i18n';
import { PageHeader } from '../../components/PageHeader';
import { Notice } from '../../components/Notice';

interface ManageCardProps {
  id: string;
  title: string;
  /** The thing's name, in the confirm sheet, and the delete row's name to screen readers. */
  name: string;
  removeName: string;
  meta?: string;
  confirm: { title: string; yes: string; body: string };
  onDelete: () => Promise<void>;
  /** Rows before Delete. */
  children?: ReactNode;
}

/** The actions of a saved preset or bill: a red Delete row that opens the confirm sheet. */
export function ManageCard(props: ManageCardProps) {
  const [confirming, setConfirming] = useState(false);
  const rowRef = useRef<HTMLButtonElement>(null);
  return (
    <Card id={props.id} title={props.title}>
      {props.children}
      <AddRow
        ref={rowRef}
        label={t.common.delete}
        name={props.removeName}
        Icon={TrashIcon}
        danger
        onClick={() => setConfirming(true)}
      />
      {confirming ? (
        <ConfirmSheet
          title={props.confirm.title}
          name={props.name}
          meta={props.meta}
          failed={t.common.changeNotSaved}
          yesIcon={<TrashIcon className="icon" />}
          yes={props.confirm.yes}
          closeLabel={t.common.keepIt}
          returnRef={rowRef}
          onYes={props.onDelete}
          onClose={() => setConfirming(false)}
        >
          <p>{props.confirm.body}</p>
        </ConfirmSheet>
      ) : null}
    </Card>
  );
}

/** An editor whose preset or bill is gone. */
export function NotFound(props: { title: string; back: [string, string]; text: string }) {
  return (
    <section aria-labelledby="screen-title" className="stack">
      <PageHeader title={props.title} backTo={props.back[0]} backLabel={props.back[1]} />
      <Notice tone="warning" role="alert">
        {props.text}
      </Notice>
    </section>
  );
}
