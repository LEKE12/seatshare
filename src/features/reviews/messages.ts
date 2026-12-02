import {
  ALREADY_RATED,
  BAD_STARS,
  BAD_TAGS,
  COMMENT_TOO_LONG,
  NOT_RATABLE,
  RATING_CLOSED,
} from "./ratings";
import {
  DETAILS_TOO_LONG,
  PROBLEM_ALREADY,
  PROBLEM_CLOSED,
  PROBLEM_DETAILS,
  PROBLEM_NOT_YOURS,
  REPORT_UNAVAILABLE,
} from "./reports";

// Outcome messages travel in the URL as short codes only; text from the URL is never rendered.
const MESSAGES = [
  ALREADY_RATED,
  RATING_CLOSED,
  NOT_RATABLE,
  BAD_TAGS,
  BAD_STARS,
  COMMENT_TOO_LONG,
  PROBLEM_CLOSED,
  PROBLEM_ALREADY,
  PROBLEM_DETAILS,
  PROBLEM_NOT_YOURS,
  REPORT_UNAVAILABLE,
  DETAILS_TOO_LONG,
  "Something went wrong, please try again.",
] as const;
const GENERIC = MESSAGES.length - 1;

export function codeForMessage(message: string): string {
  const i = MESSAGES.indexOf(message as (typeof MESSAGES)[number]);
  return `e${i === -1 ? GENERIC : i}`;
}

/** Unknown or tampered codes return undefined. */
export function messageForCode(code: string | undefined): string | undefined {
  const m = /^e(\d{1,2})$/.exec(code ?? "");
  return m ? MESSAGES[Number(m[1])] : undefined;
}
