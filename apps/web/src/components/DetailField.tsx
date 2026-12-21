import type { ReactNode } from 'react';
import { CategoryTile } from './CategoryTile';
import type { FieldLead } from './field-lead';
import { MemberStack } from './MemberAvatar';

/**
 * A field of a read-only detail list (`dl.detail-list`): the label, then the value, led by the
 * category tile or member avatars as the form's rows show them. Expense detail, a deleted item
 * and Activity's change card share it.
 */
export function DetailField({
  label,
  lead,
  children,
}: {
  label: ReactNode;
  lead?: FieldLead | undefined;
  children?: ReactNode;
}) {
  return (
    <div>
      <dt>{label}</dt>
      {children === undefined ? null : (
        <dd>
          {lead === undefined ? (
            children
          ) : (
            <span className="detail-value">
              <Lead lead={lead} />
              <span>{children}</span>
            </span>
          )}
        </dd>
      )}
    </div>
  );
}

function Lead({ lead }: { lead: FieldLead }) {
  if (lead.kind === 'category') return <CategoryTile visual={lead.visual} size="chip" />;
  return <MemberStack members={lead.members} />;
}
