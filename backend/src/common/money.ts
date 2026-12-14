/**
 * Money helpers working in integer cents to avoid floating point drift.
 * WooCommerce returns amounts as strings with 2 decimals ("12.50").
 */
export type Cents = number;

export function toCents(value: string | number | null | undefined | { toString(): string }): Cents {
  if (value === null || value === undefined || value === '') return 0;
  const s = typeof value === 'number' ? value.toFixed(4) : value.toString();
  if (!/^-?\d+(\.\d+)?$/.test(s.trim())) throw new Error(`Invalid money value: ${s}`);
  const n = Number(s);
  return Math.round(n * 100);
}

/** Unit costs keep 4 decimals; multiply in 1/10000 units, round half-up to cents. */
export function costTimesQty(unitCost: string | number | { toString(): string }, qty: number): Cents {
  const s = unitCost.toString();
  const tenThousandths = Math.round(Number(s) * 10000);
  return Math.round((tenThousandths * qty) / 100);
}

export function fromCents(c: Cents): string {
  const sign = c < 0 ? '-' : '';
  const abs = Math.abs(c);
  return `${sign}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, '0')}`;
}

export function sumCents(values: Cents[]): Cents {
  return values.reduce((a, b) => a + b, 0);
}
