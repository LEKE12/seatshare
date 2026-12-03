export interface Notifier {
  push(
    userId: string,
    title: string,
    body: string,
    url?: string,
  ): Promise<void>;
  /**
   * Sends one SMS. Resolves false when the SMS was not sent and the failure has already been logged (the live notifier
   * never throws, so callers that count deliveries need this). void or true means sent.
   */
  sms(phone: string, text: string): Promise<boolean | void>;
}
