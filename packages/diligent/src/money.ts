// R-#258/R-#309: dinero y monedas del motor. Un solo lugar para el catálogo y para
// la conversión a centavos (nunca se comparan flotantes).

export const MONEDAS = ['SLE', 'USD', 'EUR', 'COP'] as const
export type Moneda = (typeof MONEDAS)[number]

const AMOUNT_RE = /^-?\d{1,12}(\.\d{1,2})?$/

/** `"10"`, `"10.5"` → centavos enteros. Rechaza más de dos decimales. */
export function toCents(amount: string): number | null {
  if (!AMOUNT_RE.test(amount.trim())) return null
  const [whole, fraction = ''] = amount.trim().split('.')
  const negative = whole.startsWith('-')
  const digits = `${whole.replace('-', '')}${fraction.padEnd(2, '0')}`
  const cents = Number.parseInt(digits, 10)
  if (!Number.isFinite(cents)) return null
  return negative ? -cents : cents
}
