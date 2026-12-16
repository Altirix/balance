import { checkRate, rowsByCurrency, type ImportFile, type SourceId } from '../../features/import';
import { rateErrorMessage } from '../../features/currency/rate-text';
import { t } from '../../i18n';
import { MoneyField } from '../expenses/fields';
import { StepHeading } from './StepHeading';

const s = t.splitwise.rates;

interface Props {
  file: ImportFile;
  source: SourceId;
  baseCurrency: string;
  needed: readonly string[];
  /** Currencies of the file other than the group currency. */
  foreign: readonly string[];
  useFileRates: boolean;
  onUseFileRates: (use: boolean) => void;
  rates: Readonly<Record<string, string>>;
  onChange: (code: string, text: string) => void;
}

/**
 * Step 3: one manual rate for each currency other than the group currency (04 Algorithms section
 * 10.5). The field and the check are the own-rate input of an expense (`MoneyField`,
 * `chooseDraftRate` with a manual rate), so a rate means the same thing here.
 */
export function RatesStep({
  file,
  source,
  baseCurrency,
  needed,
  foreign,
  useFileRates,
  onUseFileRates,
  rates,
  onChange,
}: Props) {
  const counts = rowsByCurrency(file);
  return (
    <section aria-labelledby="import-step-title" className="stack">
      <StepHeading id="import-step-title">{s.title}</StepHeading>
      {source === 'settleup' ? (
        <>
          <p>{s.aboutFile(baseCurrency)}</p>
          <label className="field__check" htmlFor="import-own-rates">
            <input
              id="import-own-rates"
              type="checkbox"
              checked={!useFileRates}
              onChange={(e) => onUseFileRates(!e.target.checked)}
            />{' '}
            {s.ownRates}
          </label>
          {useFileRates ? (
            <p className="field__hint">
              {needed.length === 0
                ? s.fileCoversAll(foreign.join(', '))
                : s.fileCoversSome(
                    foreign.filter((code) => !needed.includes(code)).join(', ') || '-',
                  )}
            </p>
          ) : (
            <p className="field__hint">{s.fileIgnored}</p>
          )}
        </>
      ) : (
        <p>{s.about(baseCurrency)}</p>
      )}
      <div className="stack" role="group" aria-label={s.tableLabel}>
        {needed.map((code) => {
          const text = rates[code] ?? '';
          const check = checkRate(text, code, baseCurrency);
          const error = check.status === 'invalid' ? rateErrorMessage(check.code) : null;
          return (
            <MoneyField
              key={code}
              id={`splitwise-rate-${code}`}
              label={s.label(code, baseCurrency)}
              unit={baseCurrency}
              hint={`${s.rowsIn(counts.get(code) ?? 0, code)}. ${s.hint}`}
              value={text}
              onChange={(value) => onChange(code, value)}
              error={error}
            />
          );
        })}
      </div>
    </section>
  );
}
