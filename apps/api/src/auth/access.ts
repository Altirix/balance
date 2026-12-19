import type { Env, MiddlewareHandler } from 'hono';

/**
 * Who may call a route (0.6 goal 1, Fable review B1). Every route of the app goes through one gate
 * that declares its class: the gates of `groupAuth` and `accountAuth` declare their own, and a
 * route with no credential check declares `public`, `demo` or `group-create` with `declareAccess`.
 * The route inventory test reads the classes from the app, so a new route cannot get a class
 * without saying so.
 */
export type AccessClass =
  /** No credentials. Each has its own IP budget or none. */
  | 'public'
  /** The public demo group link: no credentials, 404 while the switch is off. */
  | 'demo'
  /** Group create: the client sends its new token; refused when only the operator creates groups. */
  | 'group-create'
  /** Group token only, no PIN grant: the unlock route that hands out grants. */
  | 'group-token'
  /** Group token, and the PIN grant when the group has a PIN. */
  | 'group-grant'
  /** Group token and grant, and a full account session. */
  | 'group-grant-session'
  /** A full account session (not a link-only one). */
  | 'account-session'
  /** Any account session, a link-only one included (D57). */
  | 'account-any-session';

const declared = new WeakMap<object, AccessClass>();

const pass: MiddlewareHandler = (_c, next) => next();

/**
 * A gate of class `access` that runs `gate` (by default, nothing). Each call makes a new
 * middleware, so one gate may be declared with different classes on different routes.
 */
export function declareAccess<E extends Env>(
  access: AccessClass,
  gate: MiddlewareHandler<E> = pass,
): MiddlewareHandler<E> {
  const declaredGate: MiddlewareHandler<E> = (c, next) => gate(c, next);
  declared.set(declaredGate, access);
  return declaredGate;
}

/** The class a gate declares, or undefined for any other handler. For the route inventory. */
export function accessOf(handler: object): AccessClass | undefined {
  return declared.get(handler);
}
