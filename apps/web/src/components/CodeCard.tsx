import type { ReactNode } from 'react';
import { Card } from './Card';
import '../styles/account.css';

interface CodeCardProps {
  id: string;
  title: string;
  /** The code or the check digits, in large mono type; never translated. */
  code: string;
  /** Shown above the code, such as its QR code. */
  before?: ReactNode;
  /** Shown under the code: how long it lasts, its rows. */
  children?: ReactNode;
}

/** A code to read out or type on another device, in a card (boards AccountDeviceCode, AccountShowCode). */
export function CodeCard({ id, title, code, before, children }: CodeCardProps) {
  return (
    <Card id={id} title={title} className="account-code split-card--roomy-top">
      {before}
      <p className="account-code__code" translate="no">
        {code}
      </p>
      {children}
    </Card>
  );
}
