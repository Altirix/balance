/**
 * Reference fold (test oracle): a frozen copy of the simple immutable projection that copied the
 * record and history maps on every event (before the F2 fix of the M1 security review). It is
 * O(n squared) and kept only so that tests can check the fast fold gives deep-equal results.
 * Do not optimise it and do not import it from src.
 */
export { ProjectionError } from './errors';
export { emptyState } from './state';
export type { ProjectionState } from './state';
export { applyEvent, project } from './project';
export { applyPending } from './pending';
