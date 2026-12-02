export type MaskReason = "phone_or_account" | "email" | "off_app";

export const OFF_APP_WARNING =
  "For your safety, keep chat and payment in SeatShare. Phone numbers and account details are hidden, and refunds only cover rides booked here.";

const EMAIL = /[A-Z0-9._%+-]+@[A-Z0-9-]+(?:\.[A-Z0-9-]+)*\.[A-Z]{2,}/gi;
// Digit runs of 10+ with up to 3 separator characters between digits. An ISO date (optionally with an HH:MM time) is matched first and kept.
const NUMBER =
  /(\d{4}-\d{2}-\d{2}(?:[ T]\d{1,2}:\d{2}(?::\d{2})?)?)|\(?\+?\d(?:[\s.\-/()]{0,3}\d){9,}/g;
const OFF_APP =
  /pay me directly|pay directly|pay cash|transfer to my account|send to my account|my account number|call me|whatsapp|my number/i;

/** Hides contact details and flags off-app talk. Emails first so digits inside them are not masked twice. */
export function maskMessage(text: string): {
  body: string;
  flagged: boolean;
  reasons: MaskReason[];
} {
  const reasons: MaskReason[] = [];
  const add = (r: MaskReason) => {
    if (!reasons.includes(r)) reasons.push(r);
  };
  let body = text.replace(EMAIL, () => {
    add("email");
    return "[email hidden]";
  });
  body = body.replace(NUMBER, (m: string, dateTime?: string) => {
    if (dateTime) return m;
    add("phone_or_account");
    return "[number hidden]";
  });
  if (OFF_APP.test(text)) add("off_app");
  return { body, flagged: reasons.length > 0, reasons };
}
