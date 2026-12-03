export type SubsidyRule = {
  kind: 'none' | 'fixed' | 'percent' | 'full';
  amountKobo: number | null;
  percent: number | null;
  monthlyCapKobo: number | null;
  allowedDays: number[] | null;
  allowedPlaceIds: string[] | null;
};

export type Membership = { companyId: string; companyName: string; role: 'staff' | 'admin' };
