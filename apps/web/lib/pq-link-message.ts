/**
 * R-#327 / m REQ/93 §3.4.1: la EOA firma (EIP-191) que su clave pública PQ y la
 * dirección PQ derivada le pertenecen. El texto se arma igual en cliente y servidor.
 */
export function normalizePqPublicKey(value: unknown): `0x${string}` | null {
  const key = typeof value === 'string' ? value.trim().toLowerCase() : ''
  return /^0x[0-9a-f]{80}$/.test(key) ? (key as `0x${string}`) : null
}

export function buildPqLinkMessage(args: {
  host: string
  pqPublicKey: string
  pqAddress: string
}): string {
  const host = String(args.host || '').trim().toLowerCase()
  const pqPublicKey = String(args.pqPublicKey || '').trim().toLowerCase()
  const pqAddress = String(args.pqAddress || '').trim().toLowerCase()
  return [
    'Learn.tg: link post-quantum wallet',
    `Host: ${host}`,
    `PQ public key: ${pqPublicKey}`,
    `PQ address: ${pqAddress}`,
  ].join('\n')
}
