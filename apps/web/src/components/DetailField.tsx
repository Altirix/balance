import type { ReactNode } from 'react';
import { CategoryTile } from './CategoryTile';
import type { FieldLead } from './field-lead';
import { MemberAvatar } from './MemberAvatar';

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
  return (
    <span className="detail-value__avatars">
      {lead.members.map((m) => (
        <MemberAvatar key={m.id} name={m.name} index={m.tone} size="mini" />
      ))}
    </span>
  );
}
