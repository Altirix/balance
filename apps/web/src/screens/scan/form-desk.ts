import { useWide } from '../../features/layout/wide';

/**
 * Whether a scan's New expense gives out its items in place (board ScanItemsDeskAssign): on a wide
 * window, when the scan hands the form its desk frame (`on`).
 */
export function useFormDesk(on: boolean): boolean {
  return useWide() && on;
}
