// Outcome messages travel in the URL as short codes only; text from the URL is never rendered.
export const COMPANY_MESSAGES = [
  'Something went wrong, please try again.',
  'Enter a company name.',
  'Enter valid email domains, like acme.ng.',
  'Enter a monthly fee of zero or more.',
  'Enter a valid Nigerian phone number.',
  'No active user has that phone number.',
  'That user already belongs to another company.',
  'Check the subsidy rule values.',
  'Company created.',
  'Company admin set.',
  'Subsidy rule saved.',
] as const;

const SQL_TO_INDEX: Record<string, number> = {
  BAD_NAME: 1, BAD_DOMAIN: 2, BAD_FEE: 3, NO_USER: 5, IN_OTHER_COMPANY: 6,
  BAD_KIND: 7, BAD_AMOUNT: 7, BAD_PERCENT: 7, BAD_CAP: 7, BAD_DAYS: 7,
};

export const COMPANY_DONE = { created: 8, admin: 9, rule: 10 } as const;

export function companyCodeForError(message: string): string {
  const key = Object.keys(SQL_TO_INDEX).find((k) => message.includes(k));
  return `c${key ? SQL_TO_INDEX[key] : 0}`;
}

export function companyMessageForCode(code: string | undefined): string | undefined {
  const m = /^c(\d{1,2})$/.exec(code ?? '');
  return m ? COMPANY_MESSAGES[Number(m[1])] : undefined;
}
