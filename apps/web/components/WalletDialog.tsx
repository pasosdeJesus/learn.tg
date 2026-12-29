'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@pasosdejesus/m/shadcn-components/ui/dialog'
import { Button } from '@pasosdejesus/m/shadcn-components/ui/button'
import {
  useInAppWalletDialog,
  resolveMessages,
  format,
  WalletPasswordInput,
  WalletRecoveryStep,
  VERIFY_WORDS,
  type InAppWalletDialogError,
  type MessageKey,
  type WalletReactMessages,
} from '@pasosdejesus/m/wallet/next'
import { exportMnemonic, type Eip1193Provider } from '@pasosdejesus/m/wallet'
import { logger } from '@pasosdejesus/m/debug'
import { signInWithInAppWallet } from '@/lib/in-app-siwe'
import { signInWithLeanSphincs } from '@/lib/pq-login'
import {
  cacheMnemonicForSession,
  canDerivePq,
  clearCachedMnemonic,
  clearStoredPqLink,
  consumeSignInSchemeOverride,
  derivePqIdentity,
  getCachedMnemonic,
  getStoredPqLink,
  linkPqWithProvider,
  saveStoredPqLink,
  type PqIdentity,
} from '@/lib/in-app-pq'
import { fetchAccountWallets } from '@/lib/wallet-account'
import { getRpcUrl } from '@/lib/rpc-url'
import { clearRestrictedCourseCopies } from '@/lib/offline-course-db'

/**
 * Clave **heredada** del respaldo confirmado (R-#249). No cambiarla: quien ya
 * respondió las tres palabras no debe volver a ver el aviso.
 */
const BACKUP_CONFIRMED_KEY = 'learn.tg.wallet.backupConfirmed'

/** Fallback de sesión fría (NextAuth #5719); no es un secreto. */
const SESSION_ADDRESS_KEY = 'learn.tg.sessionAddress'
const SESSION_SCHEME_KEY = 'learn.tg.sessionWalletScheme'
const TAG = 'wallet-dialog'

interface WalletDialogProps {
  lang?: string
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Dirección de la cookie de sesión: si ya es esta billetera, no se re-firma. */
  sessionAddress?: string
  /**
   * R-#327: fuerza el esquema del ingreso in-app. Por defecto se usa el que
   * corresponde a la cuenta (PQ si ya está vinculada y su clave se puede derivar,
   * EOA si no). El panel lo usa para "cambiar a EOA" antes de pedir la clave.
   */
  preferredScheme?: 'pq' | 'eoa'
}

/**
 * Diálogo de la billetera in-app de learn.tg (R-#244/R-#265/R-#327).
 *
 * Se apoya en el hook y las primitivas de `@pasosdejesus/m/wallet/next` para no
 * duplicar la lógica de crear/importar/desbloquear/respaldo/biometría, y añade lo
 * propio de learn.tg: la firma SIWE con invitaciones (R-#265), el RPC, la guía de
 * migración, la limpieza de copias del dispositivo (R-#256) y el flujo PQ:
 *
 * - al crear/importar/desbloquear una billetera con frase de 24 palabras, deriva
 *   el par leanSPHINCS del mismo seed y vincula su dirección PQ a la cuenta con
 *   una firma EIP-191 de la EOA (`POST /api/wallet/pq-link`);
 * - si el dispositivo ya vincula esa EOA con su PQ, el ingreso empieza por la PQ
 *   (m REQ/93 §3.4.1); un override de un solo uso permite entrar con la EOA.
 */
export function WalletDialog({
  lang = 'en',
  open,
  onOpenChange,
  sessionAddress,
  preferredScheme,
}: WalletDialogProps) {
  const locale = lang === 'es' ? 'es' : 'en'
  const migrationHref = locale === 'es' ? '/es/migracion-billetera-app' : '/en/migration-in-app-wallet'

  const messages: Partial<WalletReactMessages> = useMemo(() => ({
    importSecurity:
      locale === 'es'
        ? 'Tu frase de recuperación o clave privada nunca sale de este dispositivo. learn.tg nunca la ve.'
        : 'Your recovery phrase or private key never leaves this device. learn.tg never sees it.',
  }), [locale])

  const extra = useMemo(() => (locale === 'es'
    ? {
        pqPasswordHint:
          'Para ingresar con tu identidad post-cuántica escribe tu clave (la huella no deriva la clave PQ).',
        signingIn: 'Ingresando…',
      }
    : {
        pqPasswordHint:
          'Enter your password to sign in with your post-quantum identity (the biometric gesture does not derive the PQ key).',
        signingIn: 'Signing in…',
      }), [locale])

  const mnemonicRef = useRef<string | null>(null)
  const mnemonicPendingRef = useRef<Promise<void> | null>(null)
  const eoaRef = useRef<string | null>(null)
  const preferredRef = useRef<'pq' | 'eoa' | undefined>(preferredScheme)
  preferredRef.current = preferredScheme
  const [biometricPassword, setBiometricPassword] = useState('')
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [extraBusy, setExtraBusy] = useState(false)

  const captureMnemonicFromPassword = useCallback(async (password: string): Promise<void> => {
    try {
      const phrase = await exportMnemonic(password)
      mnemonicRef.current = phrase
      cacheMnemonicForSession(phrase)
    } catch {
      // Clave privada sin frase o password incorrecto: el desbloqueo normal
      // mostrará el error; aquí no hay frase PQ que capturar.
    }
  }, [])

  const handleInAppSignIn = useCallback(async (provider: Eip1193Provider): Promise<void> => {
    setExtraBusy(true)
    try {
      if (mnemonicPendingRef.current) {
        await mnemonicPendingRef.current
        mnemonicPendingRef.current = null
      }

      const accounts = (await provider.request({ method: 'eth_accounts' })) as string[]
      const eoa = (Array.isArray(accounts) && accounts[0] ? accounts[0] : eoaRef.current || '').toLowerCase()
      const mnemonic = mnemonicRef.current || getCachedMnemonic()
      if (mnemonic) {
        mnemonicRef.current = mnemonic
        cacheMnemonicForSession(mnemonic)
      }

      let identity: PqIdentity | null = null
      if (mnemonic && canDerivePq(mnemonic)) {
        try {
          identity = await derivePqIdentity(mnemonic)
        } catch (error) {
          logger.error(
            `pq derive failed: ${error instanceof Error ? error.message : String(error)}`,
            TAG,
          )
        }
      }

      const override = consumeSignInSchemeOverride()
      const preferred = preferredRef.current ?? override ?? undefined
      const stored = getStoredPqLink(eoa)
      const currentSession = sessionAddress?.toLowerCase()
      const currentScheme: 'pq' | 'eoa' | undefined = !currentSession
        ? undefined
        : currentSession === eoa
          ? 'eoa'
          : stored && currentSession === stored.pqAddress
            ? 'pq'
            : undefined

      // La sesión ya es de esta cuenta y no se pidió cambiar de esquema: esto es
      // sólo un desbloqueo (p. ej. desde el panel). Se evita re-firmar y, sobre
      // todo, bajar una sesión PQ a EOA por no tener la frase en memoria (biometría).
      if (currentScheme && (!preferred || preferred === currentScheme)) {
        if (currentScheme === 'eoa' && identity && mnemonic && preferred !== 'eoa') {
          const wallets = await fetchAccountWallets(eoa)
          const linked = wallets?.find((wallet) => {
            if (wallet.billetera.toLowerCase() !== identity!.address) return false
            return wallet.tipo === 'pq' || (
              typeof wallet.clave_pq === 'string'
              && wallet.clave_pq.toLowerCase() === identity!.publicKey
            )
          })
          if (!linked) {
            const link = await linkPqWithProvider({ provider, walletAddress: eoa, identity })
            if (!link.ok) logger.error(`pq link failed: ${link.reason}`, TAG)
          }
        }
        return
      }

      const pqKnown = !!identity && !!stored && stored.pqAddress === identity.address

      // 1. Si la cuenta tiene PQ vinculada en este dispositivo (y la frase permite
      //    derivarla), el ingreso empieza por PQ salvo que se pidió EOA.
      if (identity && mnemonic && pqKnown && preferred !== 'eoa') {
        try {
          await signInWithLeanSphincs(mnemonic)
          return
        } catch (error) {
          logger.error(
            `pq sign-in failed, falling back to EOA: ${error instanceof Error ? error.message : String(error)}`,
            TAG,
          )
        }
      }

      // 2. Ingreso EOA (billetera in-app): crea la cuenta si es nueva o abre la
      //    existente; es el paso que pide el usuario antes de vincular la PQ.
      await signInWithInAppWallet(provider, { lang: locale })

      if (!identity || !mnemonic || !eoa || preferred === 'eoa') return

      // 3. Con sesión EOA: ¿la PQ derivada ya está vinculada a esta cuenta?
      const wallets = await fetchAccountWallets(eoa)
      const linked = wallets?.find((wallet) => {
        if (wallet.billetera.toLowerCase() !== identity!.address) return false
        return wallet.tipo === 'pq' || (
          typeof wallet.clave_pq === 'string'
          && wallet.clave_pq.toLowerCase() === identity!.publicKey
        )
      })

      if (linked) {
        if (!pqKnown) {
          saveStoredPqLink({
            eoa,
            pqAddress: identity.address,
            pqPublicKey: identity.publicKey,
          })
          // La vinculación ya existía en el servidor (otro dispositivo o sin
          // metadatos locales): ahora sí se puede empezar por PQ.
          try {
            await signInWithLeanSphincs(mnemonic)
            return
          } catch (error) {
            logger.error(
              `pq sign-in after link lookup failed: ${error instanceof Error ? error.message : String(error)}`,
              TAG,
            )
          }
        }
        return
      }

      // 4. No está vinculada: la EOA desbloqueada firma (EIP-191) el mensaje que
      //    asocia su clave pública PQ y la dirección PQ, y se crea la fila PQ de la
      //    misma cuenta. La sesión actual sigue siendo EOA; en la próxima conexión
      //    se usará la PQ.
      if (stored && stored.pqAddress !== identity.address) {
        clearStoredPqLink(eoa)
      }
      const link = await linkPqWithProvider({ provider, walletAddress: eoa, identity })
      if (!link.ok) {
        logger.error(`pq link failed: ${link.reason}`, TAG)
      }
    } finally {
      setExtraBusy(false)
    }
  }, [locale, sessionAddress])

  const handleWalletRemoved = useCallback(async () => {
    const eoa = eoaRef.current
    localStorage.removeItem(SESSION_ADDRESS_KEY)
    localStorage.removeItem(SESSION_SCHEME_KEY)
    clearCachedMnemonic()
    clearStoredPqLink(eoa ?? undefined)
    mnemonicRef.current = null
    // R-#256 §3.5/§3.6b: sin billetera no quedan copias de cursos de pago ni de
    // contenido sensible en el dispositivo.
    await clearRestrictedCourseCopies().catch(() => {})
    onOpenChange(false)
  }, [onOpenChange])

  const dialog = useInAppWalletDialog({
    lang: locale,
    messages,
    appName: 'learn.tg',
    migrationHref,
    rpcUrl: getRpcUrl(),
    // El atajo de sesión del hook sólo mira la EOA y se saltaría el vínculo PQ
    // de una cuenta ya autenticada. Nuestro `handleInAppSignIn` usa el prop
    // `sessionAddress` y decide si es un desbloqueo o un cambio de esquema.
    sessionAddress: undefined,
    signIn: handleInAppSignIn,
    onSignedIn: () => {
      // El hook avisa tras firmar y también en el atajo de sesión vigente.
      onOpenChange(false)
    },
    onWalletRemoved: handleWalletRemoved,
    backup: { storageKey: BACKUP_CONFIRMED_KEY },
    logger,
  })

  useEffect(() => {
    if (dialog.recovery) {
      mnemonicRef.current = dialog.recovery
      cacheMnemonicForSession(dialog.recovery)
    }
  }, [dialog.recovery])

  useEffect(() => {
    if (dialog.walletInfo?.address) {
      eoaRef.current = dialog.walletInfo.address.toLowerCase()
    }
  }, [dialog.walletInfo?.address])

  useEffect(() => {
    if (dialog.status === 'locked' || dialog.status === 'no-wallet') {
      // La billetera se bloqueó (inactividad, recarga): la frase no debe quedar
      // en memoria más tiempo del que la billetera está desbloqueada.
      clearCachedMnemonic()
    }
  }, [dialog.status])

  useEffect(() => {
    setConfirmDelete(false)
  }, [dialog.step])

  const eoaAddress = dialog.walletInfo?.address?.toLowerCase()
  const storedPq = getStoredPqLink(eoaAddress)
  const sessionAddressLower = sessionAddress?.toLowerCase()
  // Un desbloqueo sobre una sesión ya abierta de esta cuenta no necesita la frase
  // (el hook no re-firma si la sesión es la EOA; aquí también cubrimos la PQ).
  const sessionForThisAccount = !!sessionAddressLower && !!eoaAddress && (
    sessionAddressLower === eoaAddress
    || (!!storedPq && sessionAddressLower === storedPq.pqAddress)
  )
  const needsPasswordForPq = dialog.step === 'locked'
    && !sessionForThisAccount
    && !!storedPq
    && !getCachedMnemonic()
  const gestureOnly = dialog.gestureOnly && !needsPasswordForPq

  const msg = (key: MessageKey): string => resolveMessages(locale, messages)[key]
  const appNameText = 'learn.tg'
  const wordsToVerify = VERIFY_WORDS
  const blocked = dialog.step === 'recovery' || dialog.step === 'verify'

  // En un celular con huella configurada, el gesto se pide de una; si la clave PQ
  // hace falta y no está en memoria, se pide la frase (password) para derivarla.
  const autoGesture = useRef(false)
  const unlockWithBiometric = dialog.unlockWithBiometric
  useEffect(() => {
    if (dialog.step !== 'locked') {
      autoGesture.current = false
      return
    }
    if (!dialog.biometricEnabled || dialog.passwordFallback || dialog.busy) return
    if (needsPasswordForPq) return
    if (autoGesture.current) return
    autoGesture.current = true
    void unlockWithBiometric()
  }, [
    dialog.step,
    dialog.biometricEnabled,
    dialog.passwordFallback,
    dialog.busy,
    needsPasswordForPq,
    unlockWithBiometric,
  ])

  const handleOpenChange = (next: boolean) => {
    if (!next && (blocked || extraBusy)) return
    if (!next) dialog.close()
    onOpenChange(next)
  }

  const errorText = (code: InAppWalletDialogError | null): string | null => {
    if (!code) return null
    switch (code) {
      case 'password-too-short': return msg('passwordTooShort')
      case 'password-mismatch': return msg('passwordMismatch')
      case 'import-needs-one': return msg('importNeedsOne')
      case 'import-both': return msg('importBoth')
      case 'invalid-mnemonic': return msg('invalidMnemonic')
      case 'wrong-password': return msg('wrongPassword')
      case 'backup-mismatch': return msg('verifyWrong')
      case 'no-csrf':
      case 'no-nonce': return msg('noCsrf')
      case 'auth-failed': return msg('authFailed')
      case 'no-rpc': return msg('noRpc')
      case 'not-unlocked': return msg('notUnlocked')
      case 'no-accounts': return msg('noAccounts')
      case 'no-webauthn': return msg('noWebauthn')
      case 'no-prf': return msg('noPrf')
      case 'no-biometric': return msg('noBiometric')
      case 'biometric-cancelled': return msg('biometricCancelled')
      default: return msg('unknownError')
    }
  }

  const hintClass = 'text-sm text-muted-foreground'

  const submitCreateImport = (event: React.FormEvent) => {
    event.preventDefault()
    if (dialog.busy) return
    if (dialog.mode === 'create') {
      void dialog.createWallet()
      return
    }
    const phrase = dialog.mnemonic.trim()
    if (phrase) {
      mnemonicRef.current = phrase
      cacheMnemonicForSession(phrase)
    } else {
      mnemonicRef.current = null
      clearCachedMnemonic()
    }
    void dialog.importWallet()
  }

  const submitUnlock = (event: React.FormEvent) => {
    event.preventDefault()
    if (dialog.busy) return
    const secret = dialog.password
    mnemonicPendingRef.current = captureMnemonicFromPassword(secret)
    void dialog.unlock(secret)
  }

  const submitUnlockAndEnableBiometric = (event: React.FormEvent) => {
    event.preventDefault()
    if (!dialog.busy && biometricPassword) {
      mnemonicPendingRef.current = captureMnemonicFromPassword(biometricPassword)
      void dialog.unlockAndEnableBiometric(biometricPassword)
    }
  }

  const submitEnableBiometric = (event: React.FormEvent) => {
    event.preventDefault()
    if (!dialog.busy && biometricPassword) void dialog.enableBiometric(biometricPassword)
  }

  const deleteSection = (label: MessageKey) => (
    confirmDelete ? (
      <div className="space-y-2">
        <p data-testid="wallet-delete-warning" className="text-sm text-destructive">
          {msg('deleteWarning')}
        </p>
        <Button
          type="button"
          variant="destructive"
          data-testid="wallet-delete-confirm"
          onClick={() => { setConfirmDelete(false); void dialog.removeWallet() }}
          disabled={dialog.busy}
        >
          {msg('deleteConfirm')}
        </Button>
        <Button
          type="button"
          variant="outline"
          data-testid="wallet-delete-cancel"
          onClick={() => setConfirmDelete(false)}
          disabled={dialog.busy}
        >
          {msg('cancel')}
        </Button>
      </div>
    ) : (
      <Button
        type="button"
        variant="outline"
        data-testid="wallet-delete"
        onClick={() => setConfirmDelete(true)}
        disabled={dialog.busy}
      >
        {msg(label)}
      </Button>
    )
  )

  const renderCreateImport = () => (
    <form onSubmit={submitCreateImport} className="space-y-4">
      <div role="group" className="flex gap-2">
        <Button
          type="button"
          variant={dialog.mode === 'create' ? 'default' : 'outline'}
          data-testid="wallet-mode-create"
          onClick={() => dialog.setMode('create')}
        >
          {msg('create')}
        </Button>
        <Button
          type="button"
          variant={dialog.mode === 'import' ? 'default' : 'outline'}
          data-testid="wallet-mode-import"
          onClick={() => dialog.setMode('import')}
        >
          {msg('import')}
        </Button>
      </div>

      {dialog.mode === 'create' ? (
        <>
          <p className={hintClass}>{msg('createDescription')}</p>
          <WalletPasswordInput
            label={msg('password')}
            value={dialog.password}
            onChange={dialog.setPassword}
            testId="wallet-password"
            autoComplete="new-password"
            lang={locale}
            messages={messages}
          />
          <WalletPasswordInput
            label={msg('passwordConfirm')}
            value={dialog.confirm}
            onChange={dialog.setConfirm}
            testId="wallet-password-confirm"
            visibilityTestId="wallet-password-confirm-visibility"
            autoComplete="new-password"
            lang={locale}
            messages={messages}
          />
          <Button type="submit" data-testid="wallet-create" disabled={dialog.busy}>
            {msg('create')}
          </Button>
        </>
      ) : (
        <>
          <p data-testid="wallet-import-security" className={hintClass}>
            {format(msg('importSecurity'), { appName: appNameText })}
          </p>
          {migrationHref && (
            <a data-testid="wallet-migration-guide" href={migrationHref} className="text-sm underline">
              {msg('migrationGuide')}
            </a>
          )}
          <label className="block space-y-1">
            <span className="text-sm">{msg('mnemonic')}</span>
            <textarea
              data-testid="wallet-mnemonic"
              value={dialog.mnemonic}
              onChange={(event) => dialog.setMnemonic(event.target.value)}
              autoComplete="off"
              className="w-full rounded-md border border-border bg-background px-3 py-2 text-sm"
            />
          </label>
          <label className="block space-y-1">
            <span className="text-sm">{msg('privateKey')}</span>
            <input
              data-testid="wallet-private-key"
              value={dialog.privateKey}
              onChange={(event) => dialog.setPrivateKey(event.target.value)}
              autoComplete="off"
              className="w-full rounded-md border border-border bg-background px-3 py-2 text-sm"
            />
          </label>
          <WalletPasswordInput
            label={msg('password')}
            value={dialog.password}
            onChange={dialog.setPassword}
            testId="wallet-password"
            autoComplete="new-password"
            lang={locale}
            messages={messages}
          />
          <WalletPasswordInput
            label={msg('passwordConfirm')}
            value={dialog.confirm}
            onChange={dialog.setConfirm}
            testId="wallet-password-confirm"
            visibilityTestId="wallet-password-confirm-visibility"
            autoComplete="new-password"
            lang={locale}
            messages={messages}
          />
          <Button type="submit" data-testid="wallet-import" disabled={dialog.busy}>
            {msg('import')}
          </Button>
        </>
      )}
    </form>
  )

  const renderProtect = () => (
    <div data-testid="wallet-protect" className="space-y-3">
      <p className="text-sm font-medium">{msg('protectTitle')}</p>
      <p className={hintClass}>{msg('protectHint')}</p>
      <Button
        type="button"
        variant={dialog.protectChoice === 'gesture' ? 'default' : 'outline'}
        data-testid="wallet-protect-gesture"
        aria-pressed={dialog.protectChoice === 'gesture'}
        onClick={() => dialog.setProtectChoice('gesture')}
      >
        {msg('protectGesture')}
      </Button>
      <Button
        type="button"
        variant={dialog.protectChoice === 'password' ? 'default' : 'outline'}
        data-testid="wallet-protect-password"
        aria-pressed={dialog.protectChoice === 'password'}
        onClick={() => dialog.setProtectChoice('password')}
      >
        {msg('protectPassword')}
      </Button>
      {dialog.biometricNotice && (
        <p data-testid="wallet-protect-notice" className="text-sm text-destructive">
          {msg(dialog.biometricNotice as MessageKey)}
        </p>
      )}
      <Button
        type="button"
        data-testid="wallet-protect-continue"
        onClick={() => { void dialog.continueProtection() }}
        disabled={dialog.busy}
      >
        {msg('protectContinue')}
      </Button>
    </div>
  )

  const renderRecovery = () => (
    <div className="space-y-3">
      <WalletRecoveryStep
        variant="dialog"
        words={(dialog.recovery ?? '').trim().split(/\s+/)}
        wordsToVerify={wordsToVerify}
        storageKey={BACKUP_CONFIRMED_KEY}
        onDone={() => { void dialog.completeBackup() }}
        lang={locale}
        messages={messages}
      />
      <p className={hintClass}>{msg('recoveryCloseBlocked')}</p>
    </div>
  )

  const renderBiometricState = () => (
    dialog.biometricEnabled ? (
      <p data-testid="wallet-biometric-status" className={hintClass}>
        {msg('biometricOn')}
      </p>
    ) : (
      <p data-testid="wallet-biometric-available" className={hintClass}>
        {msg('biometricOff')}
      </p>
    )
  )

  const renderLocked = () => (
    <div className="space-y-3">
      <p className="text-sm font-medium">{msg('unlockTitle')}</p>
      <p className={hintClass}>
        {gestureOnly ? msg('lockedDescriptionGesture') : msg('lockedDescription')}
      </p>
      {needsPasswordForPq && (
        <p data-testid="wallet-pq-password-hint" className={hintClass}>
          {extra.pqPasswordHint}
        </p>
      )}
      {renderBiometricState()}
      {dialog.biometricEnabled && (dialog.passwordFallback || needsPasswordForPq) && (
        <Button
          type="button"
          variant="outline"
          data-testid="wallet-unlock-biometric"
          onClick={() => { void dialog.unlockWithBiometric() }}
          disabled={dialog.busy || extraBusy}
        >
          {msg('biometricUnlock')}
        </Button>
      )}
      {dialog.gestureOnly && !needsPasswordForPq && (
        <Button
          type="button"
          variant="outline"
          data-testid="wallet-use-password"
          onClick={dialog.usePasswordFallback}
          disabled={dialog.busy}
        >
          {msg('usePassword')}
        </Button>
      )}
      {!gestureOnly && (
        <form onSubmit={submitUnlock} className="space-y-2">
          <WalletPasswordInput
            label={msg('password')}
            value={dialog.password}
            onChange={dialog.setPassword}
            testId="wallet-password"
            lang={locale}
            messages={messages}
          />
          <Button type="submit" data-testid="wallet-unlock" disabled={dialog.busy}>
            {msg('unlock')}
          </Button>
        </form>
      )}
      {dialog.canOfferBiometric && (
        <form onSubmit={submitUnlockAndEnableBiometric} className="space-y-2">
          <p data-testid="wallet-biometric-hint" className={hintClass}>
            {msg('biometricHint')}
          </p>
          <WalletPasswordInput
            label={msg('password')}
            value={biometricPassword}
            onChange={setBiometricPassword}
            testId="wallet-biometric-password"
            visibilityTestId="wallet-biometric-password-visibility"
            lang={locale}
            messages={messages}
          />
          <Button
            type="submit"
            data-testid="wallet-enable-biometric"
            disabled={dialog.busy || !biometricPassword}
          >
            {msg('biometricEnable')}
          </Button>
        </form>
      )}
      {dialog.biometricEnabled && (
        <Button
          type="button"
          variant="outline"
          data-testid="wallet-disable-biometric"
          onClick={() => { void dialog.disableBiometric() }}
          disabled={dialog.busy}
        >
          {msg('biometricOff')}
        </Button>
      )}
      {deleteSection('forgotPassword')}
    </div>
  )

  const renderUnlocked = () => (
    <div className="space-y-3">
      <p data-testid="wallet-address" className="break-all font-mono text-sm">
        {dialog.walletInfo?.address}
      </p>
      {renderBiometricState()}
      {dialog.canOfferBiometric && (
        <form onSubmit={submitEnableBiometric} className="space-y-2">
          <p data-testid="wallet-biometric-hint" className={hintClass}>
            {msg('biometricHint')}
          </p>
          <WalletPasswordInput
            label={msg('password')}
            value={biometricPassword}
            onChange={setBiometricPassword}
            testId="wallet-biometric-password"
            visibilityTestId="wallet-biometric-password-visibility"
            lang={locale}
            messages={messages}
          />
          <Button
            type="submit"
            data-testid="wallet-enable-biometric"
            disabled={dialog.busy || !biometricPassword}
          >
            {msg('biometricEnable')}
          </Button>
        </form>
      )}
      {dialog.biometricEnabled && (
        <Button
          type="button"
          variant="outline"
          data-testid="wallet-disable-biometric"
          onClick={() => { void dialog.disableBiometric() }}
          disabled={dialog.busy}
        >
          {msg('biometricOff')}
        </Button>
      )}
      <p className={hintClass}>{msg('signInHint')}</p>
      <Button
        type="button"
        data-testid="sign-in-wallet"
        onClick={() => { void dialog.signIn() }}
        disabled={dialog.busy || extraBusy}
      >
        {extraBusy ? extra.signingIn : msg('signIn')}
      </Button>
      {deleteSection('deleteWallet')}
    </div>
  )

  const renderBody = () => {
    if (extraBusy) {
      return (
        <p data-testid="wallet-signing-in" className={hintClass}>
          {extra.signingIn}
        </p>
      )
    }
    switch (dialog.step) {
      case 'booting':
        return <p data-testid="wallet-loading" className={hintClass}>{msg('checking')}</p>
      case 'create':
      case 'import':
        return renderCreateImport()
      case 'protect':
        return renderProtect()
      case 'recovery':
      case 'verify':
        return renderRecovery()
      case 'locked':
        return renderLocked()
      case 'unlocked':
        return renderUnlocked()
      default:
        return null
    }
  }

  const error = errorText(dialog.error)

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent data-testid="wallet-dialog" hideClose={blocked || extraBusy}>
        <DialogHeader>
          <DialogTitle>{msg('title')}</DialogTitle>
          <DialogDescription className="sr-only">{msg('title')}</DialogDescription>
        </DialogHeader>

        {renderBody()}

        {error && (
          <p
            role="alert"
            aria-live="polite"
            data-testid="wallet-dialog-error"
            className="text-sm text-destructive"
          >
            {error}
          </p>
        )}

        {!blocked && !extraBusy && dialog.step !== 'booting' && (
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => handleOpenChange(false)}>
              {msg('close')}
            </Button>
          </DialogFooter>
        )}
      </DialogContent>
    </Dialog>
  )
}
