export type ChargeStatus = 'success' | 'failed' | 'pending';
/** What the provider knows about an earlier refund or transfer. 'pending': still processing, do not re-send. */
export type LookupStatus = 'success' | 'pending' | 'failed' | 'not_found';

export interface PaymentProvider {
  readonly name: string;
  initializeCharge(input: {
    reference: string;
    amountKobo: number;
    passengerId: string;
    callbackUrl: string;
  }): Promise<{ authorizationUrl: string }>;
  verifyCharge(reference: string): Promise<{ status: ChargeStatus; amountKobo: number } | { status: 'not_found' }>;
  /** Refunds to the original card. refundRef is our idempotency key: repeating a call with it returns the first outcome. */
  refund(input: { reference: string; amountKobo: number; refundRef: string }): Promise<{ status: 'success' | 'failed'; providerRef?: string }>;
  /** Pays out to a bank account. transferRef is our idempotency key: repeating a call with it returns the first outcome. */
  transfer(input: {
    amountKobo: number;
    bankCode: string;
    accountNumber: string;
    accountName: string;
    transferRef: string;
  }): Promise<{ status: 'success' | 'failed'; providerRef?: string; reason?: string }>;
  /**
   * Asks whether an earlier refund attempt landed. Called only when re-driving a stuck claim, never on the first send.
   * The provider may not take our refundRef, so it can match on the payment reference, amount and claim time instead.
   */
  lookupRefund(input: {
    reference: string;
    refundRef: string;
    amountKobo: number;
    claimedAt: Date;
  }): Promise<{ status: LookupStatus; providerRef?: string }>;
  /** Asks whether an earlier transfer with this transferRef landed. Called only when re-driving a stuck payout. */
  lookupTransfer(transferRef: string): Promise<{ status: LookupStatus; providerRef?: string; reason?: string }>;
}
