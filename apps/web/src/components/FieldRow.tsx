import type { InputHTMLAttributes, ReactNode } from 'react';
import '../styles/details-card.css';

interface FieldRowProps extends InputHTMLAttributes<HTMLInputElement> {
  id: string;
  label: ReactNode;
}

/** A card row typed in place (Details card): the label on the left, the input on the right. */
export function FieldRow({ id, label, ...input }: FieldRowProps) {
  return (
    <li className="split-line details-card__row">
      <label className="split-line__name" htmlFor={id}>
        {label}
      </label>
      <input id={id} className="details-card__input" {...input} />
    </li>
  );
}
