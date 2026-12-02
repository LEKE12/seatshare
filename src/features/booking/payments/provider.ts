export type ChargeStatus = 'success' | 'failed' | 'pending';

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
}
