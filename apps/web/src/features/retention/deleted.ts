/*
 * A deleted group on this device (D27, O3): the delete itself, the notice after it, and a group
 * the server deleted while this device still held unsent changes (T7). The screens of Settings
 * read and write through here.
 */

export {
  deleteGroup,
  dismissDeletedNotice,
  useDeletedNotice,
  useHeldGroup,
  wipeDeletedGroup,
  type DeleteOutcome,
} from '../../group/deleted';
