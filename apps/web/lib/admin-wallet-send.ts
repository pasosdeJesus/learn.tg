/**
 * Monto en USDT de la acción "Enviar USDT" del listado de administración:
 * el 10% del Platform Score redondeado a unidades enteras
 * (73.5 -> 7, 37.51 -> 4).
 */
export function usdtSendAmountForPlatformScore(
  score: number | string | null | undefined,
): number {
  const value = Number(score ?? 0)
  if (!Number.isFinite(value) || value <= 0) return 0
  return Math.round(value * 0.1)
}
