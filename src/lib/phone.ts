/** Returns `+234XXXXXXXXXX` for a valid Nigerian mobile number, else null. */
export function normalizeNigerianPhone(input: string): string | null {
  const cleaned = input.replace(/[\s\-()]/g, '');
  let national: string;
  if (cleaned.startsWith('+234')) national = cleaned.slice(4);
  else if (cleaned.startsWith('234')) national = cleaned.slice(3);
  else if (cleaned.startsWith('0')) national = cleaned.slice(1);
  else national = cleaned;
  return /^[789][01]\d{8}$/.test(national) ? `+234${national}` : null;
}
