import { deleteE2eUsers } from './local-guard';

// Leave no e2e data behind: integration tests share this database.
export default async function globalTeardown() {
  await deleteE2eUsers();
}
