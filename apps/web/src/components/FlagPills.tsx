import '../styles/flag-pills.css';

/** The tone of a flag: the numbers do not add up, the reader was unsure, read twice, the readers
 * differ, or only the server reader (llm) or the device reader (ocr) found it. */
type FlagLook = 'total' | 'unsure' | 'twice' | 'differ' | 'llm' | 'ocr';

/**
 * Why something needs a look, as small tinted pills with a dot (board ScanItemsFlags, look C). A
 * status, not a control: a pill that adds or picks is a chip.
 */
export function FlagPills({
  flags,
}: {
  flags: readonly { key: string; look: FlagLook; text: string }[];
}) {
  if (flags.length === 0) return null;
  return (
    <span className="flag-pills">
      {flags.map((flag) => (
        <span key={flag.key} className="flag-pill" data-look={flag.look}>
          <span className="flag-pill__dot" aria-hidden="true" />
          {flag.text}
        </span>
      ))}
    </span>
  );
}
