import { useState, type ClipboardEvent } from 'react';
import type { PaymentHandle } from '@balance/schema';
import {
  normalizeHandle,
  parseBankDetails,
  readUkBank,
  ukBankValue,
  type ProjectionState,
  type UkBankDetails,
} from '@balance/core';
import { AddRow, Rows } from '../../components/Card';
import { CategoryRow } from '../../components/CategoryRow';
import { FieldRow } from '../../components/FieldRow';
import { CloseIcon } from '../../components/icons';
import { t } from '../../i18n';
import { PasteIcon } from './icons';

/** The boxes of the sheet: the account, its own name and the category it is for. */
export interface BankForm extends UkBankDetails {
  label: string;
  /** A category id, or '' for any payment. */
  useFor: string;
}

export type BankProblem = 'label' | 'name' | 'sortCode' | 'account';

interface UkBankFieldsProps {
  id: string;
  form: BankForm;
  problem: BankProblem | null;
  state: Pick<ProjectionState, 'categories'>;
  /** An IBAN came with the pasted details and is saved too. */
  ibanToo: boolean;
  onChange: (form: BankForm) => void;
  /** An IBAN found in pasted details, to save beside the account. */
  onIban: (iban: string) => void;
}

const PARTS = ['name', 'sortCode', 'account'] as const;

/**
 * One UK bank account, typed in place in one card: its own name (Energy), account name, sort
 * code, account number, and the category it is for. "Paste details from your bank app", or
 * pasting into any box, fills every box the shared text names.
 */
export function UkBankFields(props: UkBankFieldsProps) {
  const { id, form, problem, onChange } = props;
  const u = t.members.ukBank;
  const [pasteNote, setPasteNote] = useState<string | null>(null);
  /** Fill every box the pasted text names; false when it named none. */
  function fill(text: string): boolean {
    const found = parseBankDetails(text);
    if (found === null) return false;
    onChange({
      ...form,
      name: found.name ?? form.name,
      sortCode: found.sortCode ?? form.sortCode,
      account: found.account ?? form.account,
    });
    if (found.iban !== undefined) props.onIban(found.iban);
    setPasteNote(null);
    return true;
  }
  function paste(e: ClipboardEvent<HTMLInputElement>) {
    if (fill(e.clipboardData.getData('text'))) e.preventDefault();
  }
  async function pasteButton() {
    try {
      if (!fill(await navigator.clipboard.readText())) setPasteNote(u.pasteNone);
    } catch {
      setPasteNote(u.pasteDenied);
    }
  }
  const describe = (key: BankProblem) => `${id}-hint${problem === key ? ` ${id}-error` : ''}`;
  return (
    <>
      <div className="split-card">
        <Rows>
          <FieldRow
            id={`${id}-label`}
            label={u.label}
            value={form.label}
            placeholder={u.labelHint}
            autoComplete="off"
            aria-invalid={problem === 'label' ? true : undefined}
            aria-describedby={describe('label')}
            onChange={(e) => onChange({ ...form, label: e.target.value })}
          />
          {PARTS.map((key) => (
            <FieldRow
              key={key}
              id={`${id}-${key}`}
              label={u[key]}
              value={form[key]}
              autoComplete="off"
              spellCheck={false}
              autoFocus={key === 'sortCode' && form.sortCode === ''}
              inputMode={key === 'name' ? 'text' : 'numeric'}
              placeholder={key === 'sortCode' ? '00-00-00' : key === 'account' ? '00000000' : ''}
              aria-invalid={problem === key ? true : undefined}
              aria-describedby={describe(key)}
              onPaste={paste}
              onChange={(e) => onChange({ ...form, [key]: e.target.value })}
            />
          ))}
          <CategoryRow
            id={`${id}-use-for`}
            legend={u.useFor}
            categoryId={form.useFor}
            state={props.state}
            empty={u.useForNone}
            onCategory={(useFor) => onChange({ ...form, useFor })}
          />
          {form.useFor === '' ? null : (
            <li className="split-line">
              <AddRow
                Icon={CloseIcon}
                label={u.clearUseFor}
                onClick={() => onChange({ ...form, useFor: '' })}
              />
            </li>
          )}
          <li className="split-line">
            <AddRow Icon={PasteIcon} label={u.paste} onClick={() => void pasteButton()} />
          </li>
        </Rows>
      </div>
      <p id={`${id}-hint`} className="field__hint" role="status">
        {pasteNote ?? u.pasteHint}
      </p>
      {problem === null ? null : (
        <p id={`${id}-error`} className="field__error">
          {u.errors[problem]}
        </p>
      )}
      {props.ibanToo ? <p className="field__hint">{u.ibanToo}</p> : null}
    </>
  );
}

/** The boxes to start with: the saved account, or the member's name and empty numbers. */
export function startForm(saved: PaymentHandle | undefined, memberName: string): BankForm {
  const read = saved === undefined ? null : readUkBank(saved.value);
  return {
    ...(read ?? { name: memberName, sortCode: '', account: '' }),
    label: saved?.label ?? '',
    useFor: saved?.use_for ?? '',
  };
}

/**
 * The detail to save and a pasted IBAN beside it, or the box that is wrong. `taken`: the names
 * of the member's other UK accounts ('' for one with no name).
 */
export function checkBankForm(
  form: BankForm,
  taken: readonly string[],
  pastedIban: string | null,
): { field: BankProblem } | { handle: PaymentHandle; extra: PaymentHandle | undefined } {
  const label = form.label.replace(/\s+/g, ' ').trim();
  if (taken.includes(label)) return { field: 'label' };
  const result = ukBankValue(form);
  if (!result.ok) return { field: result.field };
  const iban = pastedIban === null ? null : normalizeHandle('iban', pastedIban);
  const handle: PaymentHandle = { provider: 'uk_bank', value: result.value };
  if (label !== '') handle.label = label;
  if (form.useFor !== '') handle.use_for = form.useFor as PaymentHandle['use_for'];
  return {
    handle,
    extra: iban?.ok === true ? { provider: 'iban', value: iban.value } : undefined,
  };
}
