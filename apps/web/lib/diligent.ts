// Diligent Records light (R-#258). Puente hacia el motor `@learn-tg/diligent`: el
// dominio puro, el catálogo de cuentas y las consultas de propiedad viven en el
// paquete; la app las reexporta para no cambiar los imports existentes.
export { MONEDAS, toCents, type Moneda } from '@learn-tg/diligent/money'
export {
  ACCOUNT_TIPOS,
  PERIODOS,
  PLAN_ESTADOS,
  PLAN_TIPOS,
  TX_SOURCES,
  TX_TIPOS,
  isUuid,
  validateTransaction,
  type EntryInput,
  type TransactionInput,
  type ValidationFailure,
  type ValidationResult,
} from '@learn-tg/diligent/validate'
export { SEED_ACCOUNTS } from '@learn-tg/diligent/seed'
export {
  accountBelongsToPlan,
  budgetBelongsToPlan,
  requirePlan,
  type PlanRow,
} from '@learn-tg/diligent/server/repo'
