import { PROVIDERS } from '@balance/core';
import type { PaymentHandle, PaymentProvider } from '@balance/schema';
import { CategoryTile } from './CategoryTile';
import { t } from '../i18n';

/**
 * The label of a saved payment detail: its nickname with its kind muted after it ("Energy · UK
 * bank account"), else its kind alone. `kinds` names the kinds (default: the member screen's).
 */
export function HandleLabel(props: {
  handle: PaymentHandle;
  kinds?: Readonly<Record<PaymentProvider, string>>;
}) {
  const { handle } = props;
  const kind = (props.kinds ?? t.members.handles.fields)[handle.provider];
  if (handle.label === undefined) return <>{kind}</>;
  return (
    <>
      {handle.label}
      <span className="split-line__kind"> · {kind}</span>
    </>
  );
}

/** The tile of a payment detail's row: a phone for an app link (Monzo, PayPal), else a bank. */
export function HandleTile({ provider }: { provider: PaymentProvider }) {
  const icon = PROVIDERS[provider].kind === 'link' ? 'smartphone' : 'landmark';
  return <CategoryTile visual={{ tone: 'group', icon }} />;
}
