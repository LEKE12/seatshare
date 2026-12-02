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
}
