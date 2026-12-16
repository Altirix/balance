import type { ExistingMember, MemberMapping } from '@balance/core';
import { columnIsEmpty, duplicateColumns, type ImportFile } from '../../features/import';
import { TableScroll } from '../../components/TableScroll';
import { t } from '../../i18n';
import { StepHeading } from './StepHeading';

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

  return (
    <section aria-labelledby="import-step-title" className="stack">
      <StepHeading id="import-step-title">{s.title}</StepHeading>
      <p>{s.about}</p>
      <TableScroll label={s.tableLabel}>
        <table className="import__table">
          <caption className="sr-only">{s.tableLabel}</caption>
          <thead>
            <tr>
              <th scope="col">{t.common.inTheFile}</th>
              <th scope="col">{t.common.inThisGroup}</th>
            </tr>
          </thead>
          <tbody>
            {file.members.map((member, index) => {
              const empty = columnIsEmpty(file, index);
              return (
                <tr key={member.index}>
                  <th scope="row" className="import__name">
                    {member.name}
                  </th>
                  <td>
                    <select
                      className="input"
                      aria-label={s.choiceLabel(member.name)}
                      aria-invalid={twice.has(index) ? true : undefined}
                      value={valueOf(mapping[index])}
                      onChange={(e) => choose(index, e.target.value)}
                    >
                      <option value={NEW}>{s.optionNew(member.name)}</option>
                      {existing.map((m) => {
                        const owner = taken.get(m.id);
                        const used = owner !== undefined && owner !== index;
                        return (
                          <option key={m.id} value={`${MEMBER_PREFIX}${m.id}`}>
                            {used ? s.optionTaken(m.name) : m.name}
                          </option>
                        );
                      })}
                      <option value={SKIP} disabled={!empty}>
                        {s.optionSkip}
                      </option>
                    </select>
                    {empty ? null : <p className="field__hint">{s.skipDisabled}</p>}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </TableScroll>
      {twice.size > 0 ? (
        <p role="alert" className="field__error">
          {s.twice}
        </p>
      ) : null}
      <p className="field__hint">{s.newNote}</p>
    </section>
  );
}
