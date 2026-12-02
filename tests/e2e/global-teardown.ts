import { deleteE2eUsers, localServiceClient } from './local-guard';

// Leave no e2e data behind: integration tests share this database.
export default async function globalTeardown() {
  await deleteE2eUsers();
  // Safety net: phase3 lowers the payout minimum and restores it itself; reset to the seeded ₦1,000 if it was interrupted.
  const { error } = await localServiceClient().from('policy_settings').update({ payout_min_kobo: 100000 }).eq('id', 1);
  if (error) throw error;
}
