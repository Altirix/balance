import type { ReactNode } from 'react';
import { mappedTwice, type ExistingMember, type MemberMapping } from '@balance/core';
import { Card, Rows, SelectRow } from '../../components/Card';
import { FieldError } from '../../components/Notice';

/** The words of a member step (`splitwise.members`, `exportData.into.members`). */
interface MemberStepWords {
  readonly tableLabel: string;
  readonly choiceLabel: (name: string) => string;
  readonly optionNew: (name: string) => string;
  readonly optionTaken: (name: string) => string;
  readonly twice: string;
  readonly about: string;
  /** With `canSkip`: the skip option, and the line under a member that cannot be left out. */
  readonly optionSkip?: string;
  readonly skipDisabled?: string;
}

interface Props {
  /** The card's ID and title. */
  id: string;
  title: ReactNode;
  /** The members of the file, in mapping order, with the ID of each row's select. */
  members: readonly { readonly name: string; readonly rowId: string }[];
  mapping: readonly MemberMapping[];
  existing: readonly ExistingMember[];
  /** Offers "leave out", allowed for the members it is true for. */
  canSkip?: (index: number) => boolean;
  words: MemberStepWords;
  onChange: (index: number, mapping: MemberMapping) => void;
}

const NEW = 'new';
const SKIP = 'skip';
const MEMBER_PREFIX = 'member:';

function valueOf(mapping: MemberMapping | undefined): string {
  if (mapping === undefined || mapping.kind === 'new') return NEW;
  return mapping.kind === 'skip' ? SKIP : `${MEMBER_PREFIX}${mapping.memberId}`;
}

/**
 * The member step of an import, from a CSV file or a backup: each member of the file becomes a new
 * member, a member of this group, or (CSV) nothing. The start comes from `suggestMemberMapping`. A
 * name in the file is shown as text only. A member of the group can be used by one row only.
 */
export function MembersStep(props: Props) {
  const { members, mapping, existing, canSkip, words, onChange } = props;
  const twice = mappedTwice(mapping);
  const values = members.map((_, index) => valueOf(mapping[index]));

  function choose(index: number, value: string) {
    const name = members[index]?.name ?? '';
    if (value === NEW) onChange(index, { kind: 'new', name });
    else if (value === SKIP) onChange(index, { kind: 'skip' });
    else onChange(index, { kind: 'existing', memberId: value.slice(MEMBER_PREFIX.length) });
  }

  const options = [
    NEW,
    ...existing.map((m) => `${MEMBER_PREFIX}${m.id}`),
    ...(canSkip === undefined ? [] : [SKIP]),
  ];
  const names = new Map(existing.map((m) => [`${MEMBER_PREFIX}${m.id}`, m.name]));
  return (
    <>
      <Card id={props.id} title={props.title}>
        <Rows label={words.tableLabel}>
          {members.map((member, index) => {
            const skippable = canSkip?.(index) ?? true;
            const nameOf = (value: string) => {
              const name = names.get(value);
              if (name === undefined) {
                return value === SKIP ? (words.optionSkip ?? '') : words.optionNew(member.name);
              }
              const taken = values.some((other, i) => i !== index && other === value);
              return taken ? words.optionTaken(name) : name;
            };
            return (
              <SelectRow
                key={member.rowId}
                id={member.rowId}
                label={member.name}
                sub={skippable ? undefined : words.skipDisabled}
                selectLabel={words.choiceLabel(member.name)}
                value={values[index] ?? NEW}
                options={options}
                name={nameOf}
                optionDisabled={canSkip === undefined ? undefined : (o) => o === SKIP && !skippable}
                invalid={twice.has(index)}
                onChange={(value) => choose(index, value)}
              />
            );
          })}
        </Rows>
      </Card>
      <FieldError>{twice.size > 0 && words.twice}</FieldError>
      <p className="field__hint">{words.about}</p>
    </>
  );
}
