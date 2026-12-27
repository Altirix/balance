import { AddRow } from '../../components/Card';
import { SparkleIcon } from '../../components/icons';
import { notSaved } from '../../components/useSubmit';
import { useTask } from '../../components/useTask';
import { answerNames, useNameAnswers } from '../../features/scan/names';
import { useScanAuth, useServerReader } from '../../features/scan/reader';
import { t } from '../../i18n';
import { syncInputs } from '../../state/sync-status';

/**
 * "Name 2 items with the LLM", as the last row of a list, while some printed name has no readable
 * one and this server has an LLM. Only a tap sends the names. One the LLM does not know is not
 * asked again.
 */
export function AskNames(props: {
  groupId: string;
  names: readonly string[];
  onNamed?: (asked: readonly string[], given: readonly (string | null)[]) => void;
}) {
  const auth = useScanAuth();
  const reader = useServerReader();
  const { online } = syncInputs.use();
  const answerOf = useNameAnswers(props.groupId);
  const asking = useTask(notSaved);
  const s = t.scan.scanned.naming;
  const names = props.names.filter((name) => answerOf(name) !== null);
  const unknown = asking.state.kind === 'done' ? props.names.length - names.length : 0;
  const failed = asking.problem !== null;
  if (auth === null || reader.limits === null || (names.length === 0 && unknown === 0)) return null;
  const ask = () =>
    asking.run(async () => {
      const given = await answerNames(props.groupId, auth, names);
      props.onNamed?.(names, given);
    });
  return (
    <li>
      {names.length === 0 ? null : (
        <AddRow
          Icon={SparkleIcon}
          label={asking.busy ? s.busy : s.ask(names.length)}
          sub={s.sends(reader.sentTo)}
          disabled={asking.busy || !online}
          onClick={ask}
        />
      )}
      <p role="status" className={failed ? 'field__error' : 'field__hint'}>
        {failed ? s.failed : unknown > 0 ? s.unknown(unknown) : null}
      </p>
    </li>
  );
}
