export interface Notifier {
  push(
    userId: string,
    title: string,
    body: string,
    url?: string,
  ): Promise<void>;
  sms(phone: string, text: string): Promise<void>;
}
