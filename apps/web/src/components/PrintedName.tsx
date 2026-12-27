import '../styles/printed-name.css';

/** Under an item's readable name, what its receipt prints for it; nothing without one. */
export function PrintedName({ name }: { name: string | null }) {
  if (name === null) return null;
  return (
    <>
      {' '}
      <span className="printed-name">{name}</span>
    </>
  );
}
