import type { ReactNode } from 'react';
import type { MemberOption } from '../../features/expenses/data';
import { Dropdown } from '../Dropdown';

/**
 * The one person of a row, as "Name ▾": the name opens the app's dropdown under it to swap them
 * for someone else (G122). Paid by with one payer and a split of one person both use it; the row
 * around it needs `person-pick-row` so the dropdown lines up with the name.
 */
export function PersonPick(props: {
  id: string;
  /** What the choice is for: "Paid by", "Split". */
  label: string;
  /** The person shown now. */
  value: string;
  members: readonly MemberOption[];
  /** Who else can take their place. */
  others: readonly MemberOption[];
  invalid?: boolean;
  describedBy?: string;
  onChange: (id: string) => void;
  /** Their name (`AbsentWho`), before the ▾. */
  children: ReactNode;
}) {
  const { value } = props;
  const own = props.members.find((m) => m.id === value);
  const options = [
    ...(own !== undefined && !props.others.some((o) => o.id === value) ? [own] : []),
    ...props.others,
  ];
  return (
    <Dropdown
      id={props.id}
      className="person-pick"
      label={props.label}
      invalid={props.invalid}
      describedBy={props.describedBy}
      value={value}
      options={options.map((o) => o.id)}
      name={(o) => options.find((m) => m.id === o)?.name ?? ''}
      onChange={props.onChange}
    >
      {props.children}
      <span className="person-pick__caret" aria-hidden="true">
        ▾
      </span>
    </Dropdown>
  );
}
