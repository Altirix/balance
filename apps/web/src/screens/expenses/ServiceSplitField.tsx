import type { ServiceSplit, ServiceSplitMode } from '@balance/schema';
import { SegmentedControl } from '../../components/SegmentedControl';
import { t } from '../../i18n';
import type { MemberOption } from '../../features/expenses/members';
import {
  SERVICE_SPLIT_MODES,
  chooseServiceMember,
  chooseServiceMode,
  serviceMemberOf,
} from '../../features/expenses/service-split';
import '../../styles/split.css';

interface ServiceSplitFieldProps {
  /** Prefix of the element IDs, unique on the screen. */
  idPrefix: string;
  value: ServiceSplit;
  /** Members who can pay the whole service charge, in order. */
  members: readonly MemberOption[];
  /** The member "One person" starts with: the member using the app, or the first member. */
  fallbackMemberId: string;
  onChange: (value: ServiceSplit) => void;
  /** Set when the chosen member is not in the group any more. */
  error?: string | null;
}

/**
 * How the service charge of a receipt is split (04 Algorithms 3.16): in proportion (the default),
 * equally between everyone with an item, or one person pays it all. A segmented radio group, and a
 * member list for "One person". The money of each rule is core's.
 */
export function ServiceSplitField(props: ServiceSplitFieldProps) {
  const { idPrefix, value, members, onChange } = props;
  const s = t.expenses.serviceSplit;
  const memberId = serviceMemberOf(value);
  const known = memberId === null || members.some((m) => m.id === memberId);
  const legendId = `${idPrefix}-service-split-legend`;
  const selectId = `${idPrefix}-service-split-payer`;
  const errorId = `${selectId}-error`;
  const error = props.error ?? (known ? null : s.memberMissing);
  return (
    <fieldset className="fieldset service-split">
      <legend id={legendId} className="fieldset__legend">
        {s.legend}
      </legend>
      <SegmentedControl<ServiceSplitMode>
        name={`${idPrefix}-service-split`}
        legend={s.legend}
        hideLegend
        options={SERVICE_SPLIT_MODES.map((mode) => ({ value: mode, label: s.modes[mode] }))}
        value={value.mode}
        onChange={(mode) => onChange(chooseServiceMode(value, mode, props.fallbackMemberId))}
      />
      <p className="field__hint" data-testid={`${idPrefix}-service-split-hint`}>
        {s.hints[value.mode]}
      </p>
      {memberId !== null ? (
        <div className="field">
          <label className="field__label" htmlFor={selectId}>
            {s.member}
          </label>
          <select
            id={selectId}
            className="input"
            value={known ? memberId : ''}
            aria-invalid={error === null ? undefined : true}
            aria-describedby={error === null ? undefined : errorId}
            onChange={(e) => onChange(chooseServiceMember(e.target.value))}
          >
            {known ? null : <option value="" disabled />}
            {members.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))}
          </select>
          {error === null ? null : (
            <p id={errorId} className="field__error">
              {error}
            </p>
          )}
        </div>
      ) : null}
    </fieldset>
  );
}
