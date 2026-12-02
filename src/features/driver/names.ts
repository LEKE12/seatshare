function tokens(value: string): string[] {
  return value
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
}

export function namesMatch(person: { firstName: string; lastName: string }, accountName: string): boolean {
  const first = tokens(person.firstName);
  const last = tokens(person.lastName);
  if (first.length === 0 || last.length === 0) return false;
  const account = new Set(tokens(accountName));
  return [...first, ...last].every((t) => account.has(t));
}
