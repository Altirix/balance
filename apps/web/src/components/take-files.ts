import type { ChangeEvent } from 'react';

/** The picked files of an input, which is then cleared so the same file can be picked again. */
export function takeFiles(event: ChangeEvent<HTMLInputElement>): File[] {
  const picked = [...(event.currentTarget.files ?? [])];
  event.currentTarget.value = '';
  return picked;
}

/** The `onChange` of a file input: hands on the picked files, if any. */
export const onFilesPicked =
  (onPick: (files: File[]) => void) => (event: ChangeEvent<HTMLInputElement>) => {
    const files = takeFiles(event);
    if (files.length > 0) onPick(files);
  };
