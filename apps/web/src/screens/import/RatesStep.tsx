import { checkRate, rowsByCurrency, type ImportFile, type SourceId } from '../../features/import';
import { rateErrorMessage } from '../../features/currency/rate-text';
import { t } from '../../i18n';
import { Card, Row, Rows } from '../../components/Card';
import { StepTitle } from './StepHeading';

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
  const settleUp = source === 'settleup';
  return (
    <>
      <Card id="import-step-title" title={<StepTitle>{s.title(baseCurrency)}</StepTitle>}>
        <Rows label={s.tableLabel}>
          {settleUp ? (
            <Row label={<label htmlFor="import-own-rates">{s.ownRates}</label>}>
              <input
                id="import-own-rates"
                type="checkbox"
                checked={!useFileRates}
                onChange={(e) => onUseFileRates(!e.target.checked)}
              />
            </Row>
          ) : null}
          {needed.map((code) => {
            const text = rates[code] ?? '';
            const check = checkRate(text, code, baseCurrency);
            const error = check.status === 'invalid' ? rateErrorMessage(check.code) : null;
            const id = `splitwise-rate-${code}`;
            return (
              <Row
                key={code}
                label={`1 ${code}`}
                sub={s.rowsIn(counts.get(code) ?? 0, code)}
                className="import-rate"
              >
                <input
                  id={id}
                  className="import-rate__input typed-line"
                  inputMode="decimal"
                  autoComplete="off"
                  aria-label={s.label(code, baseCurrency)}
                  aria-invalid={error === null ? undefined : true}
                  aria-describedby={error === null ? undefined : `${id}-error`}
                  placeholder={s.hint}
                  value={text}
                  onChange={(e) => onChange(code, e.target.value)}
                />
                <span className="pick-row__value">{baseCurrency}</span>
                {error === null ? null : (
                  <p id={`${id}-error`} className="field__error import-rate__error">
                    {error}
                  </p>
                )}
              </Row>
            );
          })}
        </Rows>
      </Card>
      {settleUp ? <p className="field__hint">{s.aboutFile(baseCurrency)}</p> : null}
      {settleUp && useFileRates ? (
        <p className="field__hint">
          {needed.length === 0
            ? s.fileCoversAll(foreign.join(', '))
            : s.fileCoversSome(foreign.filter((code) => !needed.includes(code)).join(', ') || '-')}
        </p>
      ) : null}
      {settleUp && !useFileRates ? <p className="field__hint">{s.fileIgnored}</p> : null}
      {settleUp ? null : <p className="field__hint">{s.about}</p>}
    </>
  );
}
