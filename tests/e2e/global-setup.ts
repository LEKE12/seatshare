import { deleteE2eUsers } from './local-guard';

export default async function globalSetup() {
  await deleteE2eUsers();
}
