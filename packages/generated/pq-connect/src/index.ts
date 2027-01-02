/**
 * `@pasosdejesus/pq-connect` — PQ identity engine
 * (https://gitlab.com/pasosdeJesus/m/-/work_items/94).
 *
 * Private, vendored engine: the post-quantum identity layer for the pdJ ecosystem. It
 * hosts the leanSPHINCS verifier (the `sphincs-160` set, pinned to the
 * `ethereum/lean-sphincs` commit), the ERC-4337 account/adapter and the deterministic
 * post-quantum account address (EIP-7997 factory over the EIP-8141 initcode).
 *
 * Not published to npm: a release is a GitLab tag `pq-connect-vX.Y.Z`; consumers vendor
 * it with `bin/m eng:sync packages/pq-connect --vendor`.
 */
export {
  EIP7997_FACTORY,
  LEANSPHINCS_VERIFIER,
  DEFAULT_ACCOUNT,
  PQ_PUBLIC_KEY_BYTES,
  KEY_SLOT,
  pqAccountSalt,
  pqAccountInitcode,
  pqAccountAddress,
  pqAddressMatchesKey,
} from './address.js'

export {
  LEANSPHINCS_MESSAGE_BYTES,
  LEANSPHINCS_SIGNATURE_BYTES,
  LEANSPHINCS_RUNTIME_CODEHASH,
  VERIFIER_DEPLOYMENTS,
  ACCOUNT_FACTORY_DEPLOYMENTS,
  ENTRY_POINT_V07,
  verifierFor,
} from './deployments.js'

export { sessionPayload40, verifyLeanSphincs } from './verify.js'

export {
  ensurePqEngine,
  createPqIdentity,
  derivePqIdentity,
  signPqPayload,
  signPqSessionPayload,
  type PqIdentity,
  type NewPqIdentity,
  type DerivePqIdentityOptions,
} from './identity.js'

export {
  normalizePqPublicKey,
  buildPqLinkMessage,
  linkPqWithProvider,
  type PqLinkFailure,
  type PqLinkClientResult,
  type PqLinkWithProviderArgs,
} from './link.js'

export {
  verifyPqSiwe,
  type PqSiweFailure,
  type PqSiweResult,
} from './siwe.js'
