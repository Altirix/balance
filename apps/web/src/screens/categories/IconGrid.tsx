import { useRef, type KeyboardEvent } from 'react';
import { LineIcon } from '../../components/CategoryTile';
import { isLineIcon, PICKER_ICONS } from '../../features/categories/visual';
import type { LineIconKey } from '../../features/categories/line-icons';
import { t } from '../../i18n';
import '../../styles/icon-grid.css';

interface IconGridProps {
  /** The stored icon: a line icon key, an emoji an older group stored, or '' for none. */
  value: string;
  onChange: (icon: string) => void;
}

/** "shopping-cart" read as words, for the radio's name. */
const spoken = (key: LineIconKey) => key.replace(/-\d+$/, '').replaceAll('-', ' ');

/**
 * The icon of a new or edited category (board CategoryIcons, "New category icon grid", gap 53):
 * 32 line icons as one radio group. A category that already has an emoji shows it as the
 * selected first tile. Arrow keys move and pick, as in any radio group.
 */
export function IconGrid({ value, onChange }: IconGridProps) {
  const c = t.categories;
  const grid = useRef<HTMLDivElement>(null);
  const emoji = value !== '' && !isLineIcon(value) ? value : null;
  const choices: string[] = [...(emoji === null ? [] : [emoji]), ...PICKER_ICONS];
  // Tab lands on the picked tile, or the first when none is picked.
  const tabStop = choices.includes(value) ? value : choices[0];

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const at = choices.indexOf(tabStop ?? '');
    const step: Record<string, number> = {
      ArrowRight: 1,
      ArrowDown: 1,
      ArrowLeft: -1,
      ArrowUp: -1,
    };
    const move = step[event.key];
    if (move === undefined) return;
    event.preventDefault();
    const next = choices[(at + move + choices.length) % choices.length];
    if (next === undefined) return;
    onChange(next);
    grid.current?.querySelector<HTMLElement>(`[data-icon="${CSS.escape(next)}"]`)?.focus();
  }

  return (
    <div
      ref={grid}
      role="radiogroup"
      aria-labelledby="category-icon-label"
      aria-describedby="category-icon-hint"
      className="icon-grid"
      onKeyDown={onKeyDown}
    >
      {choices.map((choice) => {
        const checked = choice === value;
        return (
          <button
            key={choice}
            type="button"
            role="radio"
            aria-checked={checked}
            aria-label={isLineIcon(choice) ? spoken(choice) : c.iconEmoji(choice)}
            tabIndex={choice === tabStop ? 0 : -1}
            data-icon={choice}
            className="icon-grid__tile"
            onClick={() => onChange(choice)}
          >
            {isLineIcon(choice) ? (
              <LineIcon name={choice} className="icon icon-grid__icon" />
            ) : (
              <span className="icon-grid__emoji" aria-hidden="true">
                {choice}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}
