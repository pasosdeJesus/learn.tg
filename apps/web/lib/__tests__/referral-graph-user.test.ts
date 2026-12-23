import { describe, it, expect } from 'vitest'
import { buildUserGraph } from '../referral-graph'

function fakeDb(opts: {
  self: any
  referrer?: any
  labelRows?: any[]
}) {
  const db: any = {
    selectFrom(table: string) {
      let fields: any[] = []
      const q: any = {
        select: (f: any) => {
          fields = Array.isArray(f) ? f : [f]
          return q
        },
        innerJoin: () => q,
        leftJoin: () => q,
        where: () => q,
        orderBy: () => q,
        limit: () => q,
        executeTakeFirst: async () => {
          if (table === 'usuario as u') return opts.self
          if (table === 'referralrelationship as rr') return opts.referrer || null
          return null
        },
        execute: async () => {
          if (table === 'referralrelationship as rr') return []
          if (table === 'referral_contact') return []
          if (table === 'referral_node_label') return opts.labelRows || []
          return []
        },
      }
      void fields
      return q
    },
  }
  return db
}

describe('buildUserGraph private aliases', () => {
  it('labels a node with the owner alias and exposes it in labels', async () => {
    const db = fakeDb({
      self: { id: 1, nusuario: 'ana', nombre: 'Ana' },
      referrer: { id: 10, nusuario: 'juan' },
      labelRows: [{
        target_usuario_id: 10, alias: 'Mi vecino', categoria: 'friends',
        etapa: 'care', notas: 'Orar por su familia',
      }],
    })
    const graph = await buildUserGraph(db, 1)
    const referrer = graph?.nodes.find(n => n.usuario_id === 10)
    expect(referrer).toMatchObject({
      label: 'Mi vecino',
      alias: 'Mi vecino',
      labels: [expect.objectContaining({
        alias: 'Mi vecino', categoria: 'friends', etapa: 'care', notas: 'Orar por su familia',
      })],
    })
    expect(graph?.labels).toEqual([{
      target_usuario_id: 10,
      alias: 'Mi vecino',
      categoria: 'friends',
      etapa: 'care',
      notas: 'Orar por su familia',
    }])
  })

  it('keeps the account label when the owner has no alias', async () => {
    const db = fakeDb({
      self: { id: 1, nusuario: 'ana', nombre: 'Ana' },
      referrer: { id: 10, nusuario: 'juan' },
      labelRows: [{
        target_usuario_id: 10, alias: null, categoria: 'friends',
        etapa: 'care', notas: null,
      }],
    })
    const graph = await buildUserGraph(db, 1)
    const referrer = graph?.nodes.find(n => n.usuario_id === 10)
    expect(referrer?.label).toBe('juan')
    expect(referrer?.alias).toBeUndefined()
  })
})
