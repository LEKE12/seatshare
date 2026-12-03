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
  "That invite code isn't valid.",
  "We don't have a company for that email domain.",
  'That code is wrong.',
  'That code has expired. Ask for a new one.',
  'Too many wrong codes. Ask for a new one.',
  "You're already in a company.",
  'Finish verifying your identity first.',
  "This invite link isn't valid any more.",
  'Enter a valid email address.',
  "You've joined the company.",
  'We emailed you a code. Enter it below.',
  'Invites sent.',
  'Staff member removed.',
  'Invite code changed.',
  'Enter between 1 and 50 email addresses, one per line.',
  'Invite code turned on.',
  'Invite code turned off.',
  'Only company admins can do that.',
  'Too many codes requested. Try again later.',
  'Top up at least ₦10,000.',
  'This invoice is already paid.',
  'Top-ups are only for prepaid companies.',
  'Add a note saying how it was paid.',
  'Invoice marked paid.',
  'This invoice changed. Please check the amount again.',
] as const;

/** Text shown for the join and portal flows; join.ts and invites.ts return these and the pages turn them into codes. */
export const M = {
  badCode: COMPANY_MESSAGES[11],
  noDomain: COMPANY_MESSAGES[12],
  wrongCode: COMPANY_MESSAGES[13],
  expired: COMPANY_MESSAGES[14],
  tooMany: COMPANY_MESSAGES[15],
  inCompany: COMPANY_MESSAGES[16],
  notVerified: COMPANY_MESSAGES[17],
  badInvite: COMPANY_MESSAGES[18],
  badEmail: COMPANY_MESSAGES[19],
  badInviteList: COMPANY_MESSAGES[25],
  notAdmin: COMPANY_MESSAGES[28],
  tooManyCodes: COMPANY_MESSAGES[29],
  topUpMin: COMPANY_MESSAGES[30],
  invoicePaid: COMPANY_MESSAGES[31],
  notPrepaid: COMPANY_MESSAGES[32],
  invoiceChanged: COMPANY_MESSAGES[35],
  generic: COMPANY_MESSAGES[0],
} as const;

const SQL_TO_INDEX: Record<string, number> = {
  BAD_NAME: 1, BAD_DOMAIN: 2, BAD_FEE: 3, NO_USER: 5, IN_OTHER_COMPANY: 6,
  NOT_COMPANY_ADMIN: 28, BAD_NOTE: 33, INVOICE_PAID: 31, BAD_KIND: 7, BAD_AMOUNT: 7, BAD_PERCENT: 7, BAD_CAP: 7, BAD_DAYS: 7,
};

export const COMPANY_DONE = {
  created: 8, admin: 9, rule: 10, joined: 20, codeSent: 21, invited: 22, removed: 23, codeChanged: 24, codeOn: 26, codeOff: 27, invoiceMarkedPaid: 34,
} as const;

/** The URL code for a message returned by the join and invite flows (unknown text becomes the generic code). */
export function companyCodeForMessage(message: string): string {
  const i = (COMPANY_MESSAGES as readonly string[]).indexOf(message);
  return `c${i === -1 ? 0 : i}`;
}

export function companyCodeForError(message: string): string {
  const key = Object.keys(SQL_TO_INDEX).find((k) => message.includes(k));
  return `c${key ? SQL_TO_INDEX[key] : 0}`;
}

export function companyMessageForCode(code: string | undefined): string | undefined {
  const m = /^c(\d{1,2})$/.exec(code ?? '');
  return m ? COMPANY_MESSAGES[Number(m[1])] : undefined;
}
