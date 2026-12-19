import { useRef, type KeyboardEvent } from 'react';
import { LineIcon } from '../../components/CategoryTile';
import { PICKER_ICONS } from '../../features/categories/visual';
import type { LineIconKey } from '../../features/categories/line-icons';
import '../../styles/icon-grid.css';

interface IconGridProps {
  /** The stored icon: a line icon key; anything else (none, an older emoji) picks nothing. */
  value: string;
  onChange: (icon: string) => void;
  /** The category's tone: the picked tile takes it. */
  tone: string;
}

/** "shopping-cart" read as words, for the radio's name. */
const spoken = (key: LineIconKey) => key.replace(/-\d+$/, '').replaceAll('-', ' ');

/**
 * The icon of a new or edited category (boards CategoryEdit, CategoryNew, gaps 53 and 100): 32
 * line icons as one radio group, 8 to a row. A category with an older emoji shows none picked (gap 96).
 * Arrow keys move and pick, as in any radio group.
 */
export function IconGrid({ value, onChange, tone }: IconGridProps) {
  const tiles = useRef(new Map<string, HTMLButtonElement>());
  const choices: readonly string[] = PICKER_ICONS;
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
    tiles.current.get(next)?.focus();
  }

  return (
    <div
      role="radiogroup"
      aria-labelledby="category-icon-label"
      aria-describedby="category-icon-hint"
      className="icon-grid"
      onKeyDown={onKeyDown}
    >
      {PICKER_ICONS.map((choice) => {
        const checked = choice === value;
        return (
          <button
            key={choice}
            ref={(tile) => {
              if (tile === null) tiles.current.delete(choice);
              else tiles.current.set(choice, tile);
            }}
            type="button"
            role="radio"
            aria-checked={checked}
            aria-label={spoken(choice)}
            tabIndex={choice === tabStop ? 0 : -1}
            data-icon={choice}
            data-tone={checked ? tone : undefined}
            className="icon-grid__tile"
            onClick={() => onChange(choice)}
          >
            <LineIcon name={choice} className="icon icon-grid__icon" />
          </button>
        );
      })}
    </div>
  );
}
