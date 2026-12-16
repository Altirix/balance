import type { ExistingMember, MemberMapping } from '@balance/core';
import { columnIsEmpty, duplicateColumns, type ImportFile } from '../../features/import';
import { Card, Rows, SelectRow } from '../../components/Card';
import { t } from '../../i18n';
import { StepTitle } from './StepHeading';

const s = t.splitwise.members;

interface Props {
  file: ImportFile;
  mapping: readonly MemberMapping[];
  existing: readonly ExistingMember[];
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
 * Step 2: match each column of the file to a new member, an existing member, or nothing. The
 * start comes from `suggestMemberMapping`. A name in the file is shown as text only. A column
 * can be left out only when it has no amount; a member can be used by one column only.
 */
export function MembersStep({ file, mapping, existing, onChange }: Props) {
  const twice = duplicateColumns(mapping);
  const taken = new Map<string, number>();
  mapping.forEach((m, index) => {
    if (m.kind === 'existing') taken.set(m.memberId, index);
  });

  function choose(index: number, value: string) {
    const name = file.members[index]?.name ?? '';
    if (value === NEW) onChange(index, { kind: 'new', name });
    else if (value === SKIP) onChange(index, { kind: 'skip' });
    else onChange(index, { kind: 'existing', memberId: value.slice(MEMBER_PREFIX.length) });
  }

  const options = [NEW, ...existing.map((m) => `${MEMBER_PREFIX}${m.id}`), SKIP];
  const names = new Map(existing.map((m) => [`${MEMBER_PREFIX}${m.id}`, m]));
  return (
    <>
      <Card id="import-step-title" title={<StepTitle>{s.title}</StepTitle>}>
        <Rows label={s.tableLabel}>
          {file.members.map((member, index) => {
            const empty = columnIsEmpty(file, index);
            const nameOf = (value: string) => {
              const m = names.get(value);
              if (m === undefined) return value === SKIP ? s.optionSkip : s.optionNew(member.name);
              const owner = taken.get(m.id);
              return owner !== undefined && owner !== index ? s.optionTaken(m.name) : m.name;
            };
            return (
              <SelectRow
                key={member.index}
                id={`import-member-${index}`}
                label={member.name}
                sub={empty ? undefined : s.skipDisabled}
                selectLabel={s.choiceLabel(member.name)}
                value={valueOf(mapping[index])}
                options={options}
                name={nameOf}
                optionDisabled={(o) => o === SKIP && !empty}
                invalid={twice.has(index)}
                onChange={(value) => choose(index, value)}
              />
            );
          })}
        </Rows>
      </Card>
      {twice.size > 0 ? (
        <p role="alert" className="field__error">
          {s.twice}
        </p>
      ) : null}
      <p className="field__hint">{s.about}</p>
    </>
  );
}
