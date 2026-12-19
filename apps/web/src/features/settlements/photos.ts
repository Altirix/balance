import { useLiveQuery } from '../../db/live';
import { getDb } from '../../db/schema';
import { photoRowsOf, releaseDrafts, type PhotoRow } from '../attachments/photos';
import { kickUploads } from '../attachments/queue';

/** The photos picked for a new payment, live: drafts on this device until it is saved. */
export function usePaymentPhotos(paymentId: string): PhotoRow[] {
  return useLiveQuery(() => photoRowsOf(getDb(), paymentId), [paymentId], []);
}

/** The payment is queued: its photos may upload now. It never waits for them. */
export async function releasePaymentPhotos(groupId: string, paymentId: string): Promise<void> {
  await releaseDrafts(getDb(), paymentId);
  kickUploads(groupId);
}
