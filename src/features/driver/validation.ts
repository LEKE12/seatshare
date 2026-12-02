import { z } from 'zod';

export function normalizePlate(input: string): string | null {
  const plate = input.toUpperCase().replace(/[\s-]/g, '');
  return /^[A-Z]{3}\d{3}[A-Z]{2}$/.test(plate) ? plate : null;
}

const text = z.string().trim().min(1).max(40);

export const vehicleSchema = z.object({
  plate: z.string().transform((value, ctx) => {
    const plate = normalizePlate(value);
    if (plate === null) {
      ctx.addIssue({ code: 'custom', message: 'Invalid plate number' });
      return z.NEVER;
    }
    return plate;
  }),
  make: text,
  model: text,
  colour: text,
  // Upper bound is computed at parse time so it never goes stale.
  year: z.number().int().min(1995).superRefine((year, ctx) => {
    if (year > new Date().getFullYear() + 1) {
      ctx.addIssue({ code: 'custom', message: 'Year is too far in the future' });
    }
  }),
  seats: z.number().int().min(4).max(8),
});

export const licenceSchema = z.object({
  licenceNumber: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z0-9]{11,12}$/, 'Licence number must be 11-12 letters or digits'),
});

/** Calendar-date comparison (YYYY-MM-DD); expiry on today's date is still current. */
export function isLicenceCurrent(expiryDate: string, today: Date): boolean {
  return expiryDate >= today.toISOString().slice(0, 10);
}
