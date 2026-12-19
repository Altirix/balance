import type { Ref } from 'react';
import { RosterError } from '@balance/core';
import { Notice } from '../../components/Notice';
import {
  MAX_MEMBER_NAME_LENGTH,
  MAX_MEMBER_PERIODS,
  MAX_YEAR,
  MIN_YEAR,
  normalizeLabel,
  stripForbiddenChars,
} from '@balance/schema';
import { Field } from '../../components/Field';
import { lookAlikeMember, memberNameProblem, type MemberStatus } from '../../features/roster';
import { formatShortDate } from '../../group/format';
import { t } from '../../i18n';

/** The message of a `RosterError` code; any other error is a change that was not saved. */
export function rosterMessage(error: unknown): string {
  const e = t.members.errors;
  if (!(error instanceof RosterError)) return t.common.changeNotSaved;
  return error.code === 'TOO_MANY_PERIODS' ? e.TOO_MANY_PERIODS(MAX_MEMBER_PERIODS) : e[error.code];
}

/** The text of a status, with dates in the short form. */
export function statusText(status: MemberStatus, today: string): string {
  const s = t.members.status;
  const day = (date: string) => formatShortDate(date, today);
  switch (status.kind) {
    case 'archived':
      return t.common.archived;
    case 'active':
      return status.lastDay === null ? t.common.active : s.activeUntil(day(status.lastDay));
    case 'upcoming':
      return s.upcoming(day(status.joins));
    case 'left':
      return s.left(day(status.lastDay));
  }
}

/** Why a member name cannot be saved (or null), and a member whose name looks the same. */
export function checkMemberName(
  name: string,
  others: readonly string[],
): { error: string | null; lookAlike: string | null } {
  const a = t.members.add;
  const problem = memberNameProblem(name);
  if (problem !== null) {
    const error = problem === 'chars' ? a.errorChars : a.errorName(MAX_MEMBER_NAME_LENGTH);
    return { error, lookAlike: null };
  }
  const wanted = normalizeLabel(name).toLocaleLowerCase();
  if (others.some((x) => x.toLocaleLowerCase() === wanted)) {
    return { error: a.errorDuplicate, lookAlike: null };
  }
  return { error: null, lookAlike: lookAlikeMember(name, others) };
}

interface NameFieldProps {
  id: string;
  name: string;
  hint?: string;
  error: string | null;
  lookAlike: string | null;
  readOnly?: boolean;
  autoFocus?: boolean;
  inputRef?: Ref<HTMLInputElement>;
  onChange: (name: string) => void;
}

/** A member name, with its error and a warning for a name that looks like another member's. */
export function NameField(props: NameFieldProps) {
  const { id, name, hint, error, lookAlike, readOnly, autoFocus, inputRef, onChange } = props;
  const warning = `${id}-lookalike`;
  return (
    <>
      <Field
        id={id}
        label={t.common.name}
        hint={hint}
        error={error}
        ask={{ value: name, text: t.common.ask.name }}
      >
        {(aria) => (
          <input
            ref={inputRef}
            id={id}
            className="input"
            value={name}
            autoComplete="off"
            readOnly={readOnly}
            autoFocus={autoFocus}
            onChange={(e) => onChange(stripForbiddenChars(e.target.value, false))}
            {...aria}
            aria-describedby={
              [aria['aria-describedby'], lookAlike === null ? null : warning]
                .filter(Boolean)
                .join(' ') || undefined
            }
          />
        )}
      </Field>
      {lookAlike === null ? null : (
        <Notice tone="warning" id={warning} role="status">
          {t.members.add.lookAlike(lookAlike)}
        </Notice>
      )}
    </>
  );
}

interface DateFieldProps {
  id: string;
  label: string;
  error: string | null;
  value: string;
  inputRef?: Ref<HTMLInputElement>;
  onChange: (date: string) => void;
}

/** A calendar date of the group, within the years the schema allows. */
export function DateField({ id, label, error, value, inputRef, onChange }: DateFieldProps) {
  return (
    <Field id={id} label={label} error={error}>
      {(aria) => (
        <input
          ref={inputRef}
          id={id}
          className="input"
          type="date"
          min={`${MIN_YEAR}-01-01`}
          max={`${MAX_YEAR}-12-31`}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          {...aria}
        />
      )}
    </Field>
  );
}
