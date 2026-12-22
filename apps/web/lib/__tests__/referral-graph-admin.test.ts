import { describe, it, expect } from 'vitest'
import { buildAdminGraph } from '../referral-graph'

function fakeDb(users: any[], edges: any[] = []) {
  const db: any = {
    selectFrom(table: string) {
      let fields: any[] = []
      const q: any = {
        select: (f: any) => {
          fields = Array.isArray(f) ? f : [f]
          return q
        },
        orderBy: () => q,
        where: () => q,
        execute: async () => {
          if (table === 'usuario as u' && fields.includes('u.profilescore')) return users
          if (table === 'referralrelationship as rr') return edges
          return users.map(u => ({ id: u.id }))
        },
      }
      return q
    },
  }
  return db
}

describe('buildAdminGraph', () => {
  it('marks each node with its profile score and verification (profile score > 50)', async () => {
    const db = fakeDb(
      [
        { id: 1, nusuario: 'ana', nombre: 'Ana', profilescore: 80 },
        { id: 2, nusuario: 'juan', nombre: 'Juan', profilescore: 50 },
        { id: 3, nusuario: 'maria', nombre: 'Maria', profilescore: 51 },
        { id: 4, nusuario: 'pedro', nombre: 'Pedro', profilescore: null },
      ],
      [{ referrer_id: 1, referred_id: 2 }],
    )
    const graph = await buildAdminGraph(db)
    const byId = new Map(graph.nodes.map(n => [n.usuario_id, n]))
    expect(byId.get(1)).toMatchObject({ verified: true, profilescore: 80 })
    expect(byId.get(2)).toMatchObject({ verified: false, profilescore: 50 })
    expect(byId.get(3)).toMatchObject({ verified: true, profilescore: 51 })
    expect(byId.get(4)).toMatchObject({ verified: false, profilescore: null })
    expect(graph.edges).toEqual([{ from: 'user:1', to: 'user:2', kind: 'referral' }])
  })
})
