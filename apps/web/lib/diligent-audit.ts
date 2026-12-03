'use client'

import type { Kysely } from 'kysely'
import type { DB } from '@/db/db.d'

// R-#309 §3.1: bitácora mínima de auditoría. La tabla es append-only por trigger en
// la base; aquí sólo se arma la fila y se escribe. Es intencionadamente tonta: no
// valida reglas de negocio, para no convertirse en una segunda fuente de verdad.

export type AuditAction = 'created' | 'updated' | 'deleted' | 'frame'
export type AuditEntity = 'transaction' | 'plan' | 'account' | 'budget' | 'frame'

export interface AuditInput {
  usuarioId: number
  planId: number | null
  accion: AuditAction
  entidad: AuditEntity
  entidadId?: number | null
  datos?: Record<string, unknown>
}

export interface AuditValues {
  usuario_id: number
  plan_id: number | null
  accion: AuditAction
  entidad: AuditEntity
  entidad_id: number | null
  datos: Record<string, unknown>
}

/** La fila que se inserta (pura, para probarla sin base). */
export function auditValues(input: AuditInput): AuditValues {
  return {
    usuario_id: input.usuarioId,
    plan_id: input.planId,
    accion: input.accion,
    entidad: input.entidad,
    entidad_id: input.entidadId ?? null,
    datos: input.datos ?? {},
  }
}

/**
 * Escribe la fila **dentro de la transacción** de la operación auditada (R-#309
 * §3.1): si la bitácora no se puede escribir, la operación no se confirma. Un
 * asiento sin rastro no es aceptable cuando hay auditoría externa.
 */
export async function writeAudit(db: Kysely<DB>, input: AuditInput): Promise<void> {
  await db.insertInto('diligent_audit').values(auditValues(input) as never).execute()
}
