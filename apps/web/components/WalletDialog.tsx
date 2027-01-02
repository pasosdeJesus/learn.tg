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
  useInAppWallet,
  useInAppWalletDialog,
  resolveMessages,
  format,
  WalletPasswordInput,
  WalletRecoveryStep,
  VERIFY_WORDS,
  PqIdentityPanel,
  type InAppWalletDialogError,
  type MessageKey,
  type PqIdentityMessages,
  type WalletReactMessages,
} from '@pasosdejesus/m/wallet/next'
import {
  clearCachedPqSeed,
  getCachedPqSeed,
  PqBiometricStore,
  type Eip1193Provider,
} from '@pasosdejesus/m/wallet'
import { logger } from '@pasosdejesus/m/debug'
import { createPqIdentity, derivePqIdentity, linkPqWithProvider } from 'generated-pq-connect'
import { signInWithInAppWallet } from '@/lib/in-app-siwe'
import { signInWithPqIdentity } from '@/lib/pq-sign-in'
import {
  clearPqIdentity,
  clearStoredPqBiometric,
  consumeSignInSchemeOverride,
  getStoredPqLink,
  hasPqSeed,
  hasStoredPqBiometric,
  loadPqSeed,
  PQ_BIOMETRIC_PREFIX,
  PQ_LINK_PREFIX,
  PQ_SEED_PREFIX,
  pqStorage,
} from '@/lib/in-app-pq'
import { unlinkAccountWalletRequest } from '@/lib/wallet-account'
import { displayWalletAddress } from '@/lib/wallet-display'
import { getRpcUrl } from '@/lib/rpc-url'
import { clearRestrictedCourseCopies } from '@/lib/offline-course-db'

/**
 * Clave **heredada** del respaldo confirmado (R-#249). No cambiarla: quien ya
 * respondió las tres palabras no debe volver a ver el aviso.
 */
const BACKUP_CONFIRMED_KEY = 'learn.tg.wallet.backupConfirmed'

/** Mobile: the 24 words panel scrolls inside the dialog instead of pushing the buttons off-screen. */
const RECOVERY_WORDS_CLASSES = {
  words: 'max-h-48 overflow-y-auto overscroll-contain pr-1',
}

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
   * R-#327 / m REQ/97: `'pq'` only when the user explicitly chose the
   * experimental PQ sign-in; the default is always the EOA.
   */
  preferredScheme?: 'pq' | 'eoa'
}

/**
 * Diálogo de la billetera in-app de learn.tg (R-#244/R-#265/R-#327).
 *
 * Se apoya en el hook y las primitivas de `@pasosdejesus/m/wallet/next` para no
 * duplicar la lógica de crear/importar/desbloquear/respaldo/biometría, y añade lo
 * propio de learn.tg: la firma SIWE con invitaciones (R-#265), el RPC, la guía de
 * migración, la limpieza de copias del dispositivo (R-#256) y la identidad PQ
 * experimental (R-#327 / m REQ/97):
 *
 * - la billetera EOA se crea/importa con 12 palabras y es el ingreso por omisión;
 * - la PQ es un opt-in explícito con su propia semilla de 24 palabras (respaldo
 *   mostrado una vez, cifrada para la EOA y vinculada con firma EIP-191 de la EOA);
 * - nunca se crea ni se inicia sesión PQ sin elección explícita del usuario.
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
          'Para ingresar con tu identidad post-cuántica escribe tu clave o usa la huella/Face ID si está activada.',
        signingIn: 'Ingresando…',
      }
    : {
        pqPasswordHint:
          'Enter your password to sign in with your post-quantum identity, or use fingerprint/Face ID if enabled.',
        signingIn: 'Signing in…',
      }), [locale])

  const pqMessages: Partial<PqIdentityMessages> = useMemo(() => (locale === 'es'
    ? {
        title: 'Identidad post-cuántica experimental (PQ)',
        warning:
          'Experimental: sólo para autenticación e identificación, sin fondos. La dirección PQ puede cambiar; no envíes tokens ni fondos a una dirección PQ. Tu billetera EOA sigue siendo tu cuenta principal.',
        create: 'Crear identidad PQ (experimental)',
        restore: 'Restaurar identidad PQ con sus 24 palabras',
        ownPhrase:
          'La identidad PQ usa su propia frase de recuperación de 24 palabras. No es la frase de 12 palabras de tu billetera. Anótala una sola vez: si la pierdes, sólo se afecta la identidad PQ, no tu billetera.',
        passwordLabel: 'Clave de la billetera (para cifrar la frase PQ en este dispositivo)',
        confirmPasswordLabel: 'Confirmar clave de la billetera',
        generate: 'Crear y mostrar frase de 24 palabras',
        backupTitle: 'Anota tu frase de recuperación PQ de 24 palabras',
        linked: 'Identidad PQ vinculada (experimental): {{address}}',
        signIn: 'Ingresar con PQ (experimental)',
        signInHint:
          'Escribe tu clave para descifrar la frase PQ, o usa huella/Face ID si la activaste.',
        biometricUnlock: 'Desbloquear con huella o Face ID e ingresar con PQ (experimental)',
        biometricHint:
          'Usa tu huella o Face ID para descifrar la semilla PQ experimental, o escribe tu clave.',
        biometricFailed:
          'No se pudo usar la huella o Face ID. Inténtalo de nuevo o usa tu clave.',
        biometricNote:
          'Si tienes huella o Face ID activada, se te pedirá el gesto para desbloquear la PQ la próxima vez.',
        protectBiometric: 'Proteger PQ con huella o Face ID',
        biometricSaved: 'Huella/Face ID activado para la identidad PQ.',
        biometricUnavailable: 'Huella/Face ID no disponible para esta billetera.',
        unlink: 'Desvincular identidad PQ (experimental)',
        unlinked: 'Identidad PQ desvinculada de esta cuenta y borrada de este dispositivo.',
        needEoaSession:
          'Ingresa con tu billetera EOA para gestionar la identidad PQ experimental.',
        seedMissing:
          'La frase PQ no está guardada en este dispositivo. Crea una nueva identidad PQ o restáurala con sus 24 palabras.',
        restoreLabel: 'Frase PQ de 24 palabras',
        restoreButton: 'Restaurar y vincular',
        wrongPassword: 'Clave incorrecta.',
        linkFailed: 'No se pudo vincular la identidad PQ: {{reason}}',
        passwordInvalid: 'La clave debe tener al menos 8 caracteres.',
        passwordMismatch: 'Las claves no coinciden.',
        phraseInvalid: 'La frase PQ debe tener 24 palabras válidas.',
        pqSessionNotice:
          'Estás en una sesión PQ experimental. Cambia a tu billetera EOA para esta acción.',
      }
    : {
        title: 'Experimental post-quantum identity (PQ)',
        warning:
          'Experimental: authentication and identification only, no funds. The PQ address may change; do not send tokens or funds to a PQ address. Your EOA wallet remains your main account.',
        create: 'Create PQ identity (experimental)',
        restore: 'Restore PQ identity with its 24 words',
        ownPhrase:
          'The PQ identity uses its own 24-word recovery phrase. It is not the 12-word phrase of your wallet. Save it once: if you lose it, only the PQ identity is affected, not your wallet.',
        passwordLabel: 'Wallet password (to encrypt the PQ phrase on this device)',
        confirmPasswordLabel: 'Confirm wallet password',
        generate: 'Create and show 24-word phrase',
        backupTitle: 'Save your 24-word PQ recovery phrase',
        linked: 'PQ identity linked (experimental): {{address}}',
        signIn: 'Sign in with PQ (experimental)',
        signInHint:
          'Enter your password to decrypt the PQ phrase, or use fingerprint/Face ID if enabled.',
        biometricUnlock: 'Unlock with fingerprint or Face ID and sign in with PQ (experimental)',
        biometricHint:
          'Use your fingerprint or Face ID to decrypt the experimental PQ seed, or enter your password.',
        biometricFailed:
          'Could not use fingerprint or Face ID. Try again or use your password.',
        biometricNote:
          'If fingerprint or Face ID is enabled, you will be asked for the gesture to unlock PQ next time.',
        protectBiometric: 'Protect PQ with fingerprint or Face ID',
        biometricSaved: 'Fingerprint/Face ID enabled for the PQ identity.',
        biometricUnavailable: 'Fingerprint/Face ID is not available for this wallet.',
        unlink: 'Unlink PQ identity (experimental)',
        unlinked: 'PQ identity unlinked from this account and removed from this device.',
        needEoaSession: 'Sign in with your EOA wallet to manage the experimental PQ identity.',
        seedMissing:
          'The PQ phrase is not stored on this device. Create a new PQ identity or restore it with its 24 words.',
        restoreLabel: 'PQ 24-word phrase',
        restoreButton: 'Restore and link',
        wrongPassword: 'Wrong password.',
        linkFailed: 'Could not link the PQ identity: {{reason}}',
        passwordInvalid: 'The password must be at least 8 characters long.',
        passwordMismatch: 'Passwords do not match.',
        phraseInvalid: 'The PQ phrase must be 24 valid words.',
        pqSessionNotice:
          'You are in an experimental PQ session. Switch to your EOA wallet for this action.',
      }), [locale])

  const eoaRef = useRef<string | null>(null)
  const preferredRef = useRef<'pq' | 'eoa' | undefined>(preferredScheme)
  preferredRef.current = preferredScheme
  const [biometricPassword, setBiometricPassword] = useState('')
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [extraBusy, setExtraBusy] = useState(false)
  const pqDecryptPendingRef = useRef<Promise<void> | null>(null)
  const [pqBusy, setPqBusy] = useState(false)
  const autoPqGesture = useRef(false)
  const capturePqSeedFromPassword = useCallback(async (password: string): Promise<void> => {
    const eoa = eoaRef.current
    if (!eoa || !hasPqSeed(eoa)) return
    try {
      await loadPqSeed(eoa, password)
    } catch {
      // Clave incorrecta: el desbloqueo normal mostrará el error; si no hay
      // semilla descifrada, el ingreso PQ explícito fallará con auth-failed.
    }
  }, [])

  const handleInAppSignIn = useCallback(async (provider: Eip1193Provider): Promise<void> => {
    setExtraBusy(true)
    try {
      if (pqDecryptPendingRef.current) {
        await pqDecryptPendingRef.current
        pqDecryptPendingRef.current = null
      }

      const accounts = (await provider.request({ method: 'eth_accounts' })) as string[]
      const eoa = (Array.isArray(accounts) && accounts[0] ? accounts[0] : eoaRef.current || '').toLowerCase()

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

      // La sesión ya es de esta cuenta y no se pidió cambiar de esquema: es sólo
      // un desbloqueo (p. ej. desde el panel). No se re-firma ni se baja una
      // sesión PQ a EOA.
      if (currentScheme && (!preferred || preferred === currentScheme)) return

      // La PQ nunca es el ingreso por omisión (m REQ/97 §1.1): sólo cuando el
      // usuario la eligió explícitamente en el selector o el diálogo.
      if (preferred === 'pq') {
        const seed = getCachedPqSeed(eoa)
        if (!seed) {
          logger.error('pq sign-in requested without a decrypted PQ seed', TAG)
          throw new Error('auth-failed')
        }
        try {
          await signInWithPqIdentity(seed)
          return
        } catch (error) {
          logger.error(
            `pq sign-in failed: ${error instanceof Error ? error.message : String(error)}`,
            TAG,
          )
          throw new Error('auth-failed')
        }
      }

      // Ingreso EOA (por omisión): crea la cuenta si es nueva u abre la existente.
      await signInWithInAppWallet(provider, { lang: locale })
    } finally {
      setExtraBusy(false)
    }
  }, [locale, sessionAddress])

  const handleWalletRemoved = useCallback(async () => {
    const eoa = eoaRef.current
    localStorage.removeItem(SESSION_ADDRESS_KEY)
    localStorage.removeItem(SESSION_SCHEME_KEY)
    clearCachedPqSeed()
    clearPqIdentity(eoa ?? undefined)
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
      // If there was already a session (panel unlock / scheme switch), keep the
      // dialog open so the unlocked step (with experimental PQ management) stays
      // usable. A new sign-in or an explicit scheme choice closes it.
      if (sessionAddress && !preferredRef.current) return
      onOpenChange(false)
    },
    onWalletRemoved: handleWalletRemoved,
    backup: { storageKey: BACKUP_CONFIRMED_KEY },
    logger,
  })

  const inApp = useInAppWallet()

  useEffect(() => {
    if (dialog.walletInfo?.address) {
      eoaRef.current = dialog.walletInfo.address.toLowerCase()
    }
  }, [dialog.walletInfo?.address])

  useEffect(() => {
    if (dialog.status === 'locked' || dialog.status === 'no-wallet') {
      // La billetera se bloqueó (inactividad, recarga): la semilla PQ no debe
      // quedar en memoria más tiempo del que la billetera está desbloqueada.
      clearCachedPqSeed()
    }
  }, [dialog.status])

  useEffect(() => {
    setConfirmDelete(false)
  }, [dialog.step])

  const eoaAddress = dialog.walletInfo?.address?.toLowerCase()
  const storedPq = getStoredPqLink(eoaAddress)
  const pqSeedAvailable = hasPqSeed(eoaAddress)
  const pqBiometricReady = hasStoredPqBiometric(eoaAddress)
  const sessionAddressLower = sessionAddress?.toLowerCase()
  // Un desbloqueo sobre una sesión ya abierta de esta cuenta no necesita la clave
  // (el hook no re-firma si la sesión es la EOA; aquí también cubrimos la PQ).
  const sessionForThisAccount = !!sessionAddressLower && !!eoaAddress && (
    sessionAddressLower === eoaAddress
    || (!!storedPq && sessionAddressLower === storedPq.pqAddress)
  )
  const isEoaSession = !!sessionAddressLower && !!eoaAddress && sessionAddressLower === eoaAddress
  const isPqSession = !!sessionAddressLower && !!storedPq && sessionAddressLower === storedPq.pqAddress
  // Only an explicit PQ sign-in needs the password to decrypt the PQ seed; the
  // biometric gesture cannot derive the PQ key (m REQ/97 §6).
  const needsPasswordForPq = dialog.step === 'locked'
    && preferredScheme === 'pq'
    && !sessionForThisAccount
    && !!storedPq
    && pqSeedAvailable
    && !getCachedPqSeed(eoaAddress)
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
    if (!next) {
      clearCachedPqSeed()
      dialog.close()
    }
    onOpenChange(next)
  }

  const handlePqBiometricSignIn = useCallback(async (): Promise<void> => {
    if (!eoaAddress || !storedPq || pqBusy) return
    const storage = pqStorage()
    if (!storage) return
    setPqBusy(true)
    try {
      const sealed = await new PqBiometricStore(storage, PQ_BIOMETRIC_PREFIX).unseal(eoaAddress)
      if (!sealed) {
        logger.error('pq biometric record unavailable', TAG)
        return
      }
      if (sealed.pqAddress !== storedPq.pqAddress.toLowerCase()) {
        logger.error('pq biometric seed address mismatch', TAG)
        return
      }
      await signInWithPqIdentity(sealed.mnemonic)
      onOpenChange(false)
    } catch (error) {
      logger.error(
        `pq biometric sign-in failed: ${error instanceof Error ? error.message : String(error)}`,
        TAG,
      )
    } finally {
      setPqBusy(false)
    }
  }, [eoaAddress, onOpenChange, pqBusy, storedPq])

  const handleDisableBiometric = async () => {
    await dialog.disableBiometric()
    const eoa = eoaRef.current || eoaAddress
    clearStoredPqBiometric(eoa ?? undefined)
  }

  useEffect(() => {
    if (dialog.step !== 'locked' || preferredScheme !== 'pq') {
      autoPqGesture.current = false
      return
    }
    if (!storedPq || !pqBiometricReady || pqBusy) return
    if (autoPqGesture.current) return
    autoPqGesture.current = true
    void handlePqBiometricSignIn()
  }, [dialog.step, preferredScheme, storedPq, pqBiometricReady, pqBusy, handlePqBiometricSignIn])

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
    void dialog.importWallet()
  }

  const submitUnlock = (event: React.FormEvent) => {
    event.preventDefault()
    if (dialog.busy) return
    const secret = dialog.password
    pqDecryptPendingRef.current = capturePqSeedFromPassword(secret)
    void dialog.unlock(secret)
  }

  const submitUnlockAndEnableBiometric = (event: React.FormEvent) => {
    event.preventDefault()
    if (!dialog.busy && biometricPassword) {
      pqDecryptPendingRef.current = capturePqSeedFromPassword(biometricPassword)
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
        classNames={RECOVERY_WORDS_CLASSES}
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
          {pqBiometricReady ? pqMessages.biometricHint : extra.pqPasswordHint}
        </p>
      )}
      {preferredScheme === 'pq' && pqBiometricReady && storedPq && (
        <Button
          type="button"
          variant="outline"
          data-testid="wallet-pq-biometric-unlock"
          onClick={() => { void handlePqBiometricSignIn() }}
          disabled={dialog.busy || pqBusy}
        >
          {pqMessages.biometricUnlock}
        </Button>
      )}
      {renderBiometricState()}
      {dialog.biometricEnabled && dialog.passwordFallback && !needsPasswordForPq && (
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
          onClick={() => { void handleDisableBiometric() }}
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
        {displayWalletAddress(dialog.walletInfo?.address, { scheme: 'eoa' })}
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
          onClick={() => { void handleDisableBiometric() }}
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
      <PqIdentityPanel
        eoaAddress={eoaAddress}
        isEoaSession={isEoaSession}
        isPqSession={isPqSession}
        biometricEnabled={dialog.biometricEnabled}
        getProvider={() => inApp.getProvider(getRpcUrl())}
        pq={{ createIdentity: createPqIdentity, deriveIdentity: derivePqIdentity }}
        linkPq={({ provider, walletAddress, identity }) => linkPqWithProvider({
          provider,
          walletAddress,
          identity,
          appName: 'Learn.tg',
        })}
        unlinkPq={({ walletAddress, pqAddress }) => unlinkAccountWalletRequest(walletAddress, pqAddress)}
        signInPq={async (mnemonic) => { await signInWithPqIdentity(mnemonic) }}
        lang={locale}
        messages={pqMessages}
        seedPrefix={PQ_SEED_PREFIX}
        linkPrefix={PQ_LINK_PREFIX}
        biometricPrefix={PQ_BIOMETRIC_PREFIX}
        backupStorageKey={`${BACKUP_CONFIRMED_KEY}.pq`}
        formatAddress={(address) => displayWalletAddress(address, { tipo: 'pq' })}
        onSignedIn={() => { onOpenChange(false) }}
        logger={logger}
      />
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
      <DialogContent
        data-testid="wallet-dialog"
        hideClose={blocked || extraBusy}
        className="max-h-[90dvh] w-[min(32rem,calc(100vw-2rem))] max-w-[min(32rem,calc(100vw-2rem))] overflow-y-auto overscroll-contain"
      >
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
