/** An error class of core that carries a `code`: `MoneyError`, `SplitError`, and the rest. */
type CodedError = abstract new (...args: never[]) => Error & { readonly code: string };

/**
 * Runs `run` and returns the `code` of the error it throws, or undefined when it does not throw.
 * With `types`, only those error classes count; with none, any error with a string `code` does.
 * Any other error is thrown again, so a crash never passes as a refusal.
 */
export function codeOf(run: () => unknown, ...types: CodedError[]): string | undefined {
  try {
    run();
  } catch (error) {
    const code = (error as { code?: unknown }).code;
    const known = types.length === 0 || types.some((type) => error instanceof type);
    if (known && typeof code === 'string') return code;
    throw error;
  }
  return undefined;
}

/** `codeOf` for the given error classes, for a file that checks one kind of refusal. */
export function codeOfFor(...types: CodedError[]): (run: () => unknown) => string | undefined {
  return (run) => codeOf(run, ...types);
}

/**
 * Runs `run` and returns the error it throws, for checks on its fields.
 * Fails when it does not throw; an error of another type is thrown again.
 */
export function thrownBy<E extends Error>(
  run: () => unknown,
  type: abstract new (...args: never[]) => E,
): E {
  try {
    run();
  } catch (error) {
    if (error instanceof type) return error;
    throw error;
  }
  throw new Error(`expected a ${type.name}`);
}
