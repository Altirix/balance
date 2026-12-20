/**
 * The quiet line between two day heads when days with no entries lie between them: a dashed
 * rule with "···" in the middle. Decorative: the day heads already say which days they are.
 */
export function DayGap() {
  return (
    <div className="text-meta day-gap" aria-hidden="true">
      <span>···</span>
    </div>
  );
}
