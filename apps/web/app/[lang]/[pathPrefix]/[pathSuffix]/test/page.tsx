'use client'

import { useSession } from 'next-auth/react'
import { use, useEffect, useState, useRef } from 'react'
import Link from 'next/link'
import { useMemo } from 'react'
import { createComponentT } from '@/lib/hooks/useTranslation'
import { useAuthAddress } from '@/lib/hooks/useAuthAddress'
import { useAuthedApi } from '@/lib/hooks/useAuthedApi'
import { useOfflineQueue } from '@/lib/hooks/useOfflineQueue'
import { getProfileScore, profileScoreBelowMinimum, MIN_PROFILE_SCORE_FOR_SCHOLARSHIP } from '@/lib/offline-profile'
import { shouldQueueSubmission } from '@/lib/offline-submit'
import { courseKey, getStoredPuzzle } from '@/lib/offline-course-db'
import { usePublicClient } from '@/lib/hooks/useWallet'
import { useWriteContract } from '@/lib/hooks/useWriteContract'

import { useGuideData } from '@/lib/hooks/useGuideData'
import { useScholarshipData } from '@/lib/hooks/useScholarshipData'
import { MaintenanceBanner } from '@/components/MaintenanceBanner'
import { Button } from '@pasosdejesus/m/shadcn-components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@pasosdejesus/m/shadcn-components/ui/card'
import { cn } from '@pasosdejesus/m/shadcn-components/cn'
import { keypadLetters } from '@/lib/crossword-keypad'

interface WordPlacement {
  word: string
  row: number
  col: number
  direction: 'across' | 'down'
  number: number
  clue: string
}

interface Cell {
  letter: string
  number?: number
  isBlocked: boolean
  userInput: string
  belongsToWords: number[]
}

export default function Page({
  params,
}: {
  params: Promise<{
    lang: string
    pathPrefix: string
    pathSuffix: string
  }>
}) {
  const [isLoading, setIsLoading] = useState(true)
  const { address } = useAuthAddress()
  const { data: session } = useSession()
  const { ready, mismatch, authedGet, authedPost } = useAuthedApi()
  // R-#241/R-#242: respuestas que no pudieron enviarse sin conexión.
  const { isOffline, pending, enqueue, lastRejection, clearLastRejection } = useOfflineQueue()
  const { data: hash, writeContract } = useWriteContract()
  const publicClient = usePublicClient()
  const parameters = use(params)
  const { lang, pathPrefix, pathSuffix } = parameters
  const t = useMemo(() => createComponentT(lang, {"en":{"loading":"Loading test...","error":"Error: ","notFound":"Test not found.","credentialEarnedPrefix":"Course credential earned! View it on your","credentialEarnedLink":"public profile"},"es":{"loading":"Cargando prueba...","error":"Error: ","notFound":"Prueba no encontrada.","credentialEarnedPrefix":"¡Credencial del curso obtenida! Mírala en tu","credentialEarnedLink":"perfil público"}}), [lang])

  const {
    course,
    loading,
    error,
    myGuide,
    guideNumber,
    coursePath,
  } = useGuideData({ lang, pathPrefix, pathSuffix })

  // R-#314: datos del curso y de la bóveda para el aviso prominente de si podrá
  // reclamar la beca. Sin billetera también trae los fondos del curso (públicos).
  const sData = useScholarshipData({ courseId: course?.id, address: address || undefined })
  const { fetchScholarship } = sData

  useEffect(() => {
    if (!course?.id) return
    // Sin conexión no hay ni que intentar: el crucigrama sale del dispositivo.
    if (typeof navigator !== 'undefined' && !navigator.onLine) return
    fetchScholarship()
  }, [course?.id, fetchScholarship])

  const [thisGuidePath, setThisGuidePath] = useState('')
  const [grid, setGrid] = useState<Cell[][]>([])
  const [placements, setPlacements] = useState<WordPlacement[]>([])
  const [flashError, setFlashError] = useState('')
  // Un crucigrama que la ruta no pudo construir (guía sin preguntas, generador
  // caído, guía inexistente) se dice aquí, con un botón para reintentar. Antes se
  // pintaba una cuadrícula vacía sin explicación (falla silenciosa, 2026-11-05).
  const [puzzleError, setPuzzleError] = useState('')
  const [puzzleRetry, setPuzzleRetry] = useState(0)
  const [flashSuccess, setFlashSuccess] = useState('')
  const [flashWarning, setFlashWarning] = useState('')
  const [scholarshipTx, setScholarshipTx] = useState('')
  const [credentialEarned, setCredentialEarned] = useState(false)
  const [credentialUserId, setCredentialUserId] = useState<number | null>(null)
  const [isSubmitting, setIsSubmitting] = useState(false)

  // New state for robust navigation
  const [direction, setDirection] = useState<'across' | 'down'>('across')
  const [activeCell, setActiveCell] = useState({ row: -1, col: -1 })
  const inputRefs = useRef<Array<Array<HTMLInputElement | null>>>([]);
  // R-#19: selección táctil (arrastrar).
  const draggingRef = useRef(false)


  useEffect(() => {
    if (hash) {
      const locale = lang === 'es' ? 'es' : 'en'
      const uiMsg = {
        es: {
          txProcessing: 'Procesando transacción...',
        },
        en: {
          txProcessing: 'Processing transaction...',
        },
      }
      setFlashWarning(uiMsg[locale].txProcessing)

      publicClient?.waitForTransactionReceipt({ hash }).
        then((receipt) => {
          console.log('Transaction receipt', receipt)
          if (myGuide) {
            // @ts-ignore
            myGuide.receivedScholarship = true 
          }
          setFlashWarning('')
      }).catch((e) => {
        console.error(e)
        setFlashError(e.message)
        setFlashWarning('')
      })
    }
  }, [hash, publicClient, lang, myGuide])

  useEffect(() => {
    const loadCrossword = async () => {
      // Sin conexión no se puede (ni hace falta) comprobar la billetera contra el
      // servidor: el crucigrama sale del dispositivo y la respuesta se encola
      // (R-#242). El operador lo pidió el 2026-09-23 tras probar en Android ("en
      // modo sin conexión los requisitos de billetera podrían bajarse, al menos con
      // la billetera in-app").
      const offline = typeof navigator !== 'undefined' && !navigator.onLine
      // Partial login: do not fetch with a mismatched identity.
      if (mismatch) {
        setIsLoading(false)
        return
      }
      // Wait until the identity is resolved (cold session #5719). R-#256: sin
      // conexión la sesión no se resuelve (su petición no sale) y el crucigrama
      // sale del store del dispositivo, así que no se espera a `ready`.
      if (!ready && !offline) return
      if (!course || !guideNumber) { // R-#314: se puede resolver sin billetera
        setIsLoading(false);
        return;
      }
      
      setIsLoading(true)
      const storageKey = `crossword-state-${address || 'anon'}`
      const savedStateJSON = localStorage.getItem(storageKey)

      const fetchAndSetNewCrossword = async () => {
        /** El crucigrama descargado de esta guía (sin respuestas), si está. */
        const useStoredCrossword = async (): Promise<boolean> => {
          // R-#256 §3.3: sin conexión se usa el crucigrama **descargado**, que es el
          // que se guardó sin respuestas; la respuesta se encola (R-#242).
          const stored = await getStoredPuzzle(courseKey(lang, pathPrefix), pathSuffix).catch(() => null)
          // R-#256: un crucigrama sin pistas no es un crucigrama (una copia guardada
          // sin sesión, o de un despliegue que no sirve el puzzle): se trata como
          // ausente para decir la verdad en vez de pintar una cuadrícula vacía.
          if (!stored?.grid || !stored?.placements?.length) return false
          const offlineState = {
            grid: stored.grid,
            placements: stored.placements,
            courseId: course.id,
            guideId: guideNumber,
          }
          setGrid(offlineState.grid)
          setPlacements(offlineState.placements)
          setThisGuidePath(`/${lang}/${pathPrefix}/${pathSuffix}`)
          localStorage.setItem(storageKey, JSON.stringify(offlineState))
          inputRefs.current = stored.grid.map(() => [])
          return true
        }

        // Sin conexión no hay nada que pedir: el crucigrama está en el dispositivo.
        if (offline) {
          console.log('Offline: using the downloaded puzzle')
          const ok = await useStoredCrossword()
          if (!ok) setPuzzleError(uiMsg[locale].offlineNoPuzzle)
          setIsLoading(false)
          return
        }

        console.log('Fetching new crossword')
        try {
          // Standard mechanism: same-origin, identity hint only, no token (R-#233).
          const urlc =
            `/api/crossword?courseId=${course.id}` +
            `&lang=${lang}` +
            `&prefix=${pathPrefix}` +
            `&guide=${pathSuffix}` +
            `&guideNumber=${guideNumber}`

          console.log(`Fetching Crossword: ${urlc}`)
          const response = await authedGet<any>(urlc)

          if (response.data.message) {
            throw new Error(response.data.message)
          }

          const newState = {
            grid: response.data.grid,
            placements: response.data.placements,
            courseId: course.id,
            guideId: guideNumber,
          }

          setGrid(newState.grid)
          setPlacements(newState.placements)
          setPuzzleError('')
          setThisGuidePath(`/${lang}/${pathPrefix}/${pathSuffix}`)
          localStorage.setItem(storageKey, JSON.stringify(newState))
          console.log('[metrics] Game start tracked server-side')

          inputRefs.current = response.data.grid.map(() => [])
        } catch (err: any) {
          console.error(err)
          // Si el servidor no responde (o se cae la conexión a mitad), se usa el
          // crucigrama descargado. Antes la página solo mostraba el error y el
          // puzzle descargado no se podía abrir (reporte del operador, 2026-09-23).
          const ok = await useStoredCrossword()
          if (!ok) {
            // La ruta explica por qué no hay crucigrama (`guide_not_found`,
            // `puzzle_unavailable`); axios solo diría "Request failed with status
            // code 422", así que se prefiere el mensaje del cuerpo.
            const detail = err?.response?.data?.error || err?.message || ''
            setPuzzleError(
              uiMsg[locale].puzzleUnavailable.replace('{{0}}', detail),
            )
          }
        } finally {
          setIsLoading(false)
        }
      }

      if (savedStateJSON) {
        try {
          const savedState = JSON.parse(savedStateJSON)
          if (
            savedState.grid &&
            // Una copia sin pistas (la que se guardaba cuando la ruta respondía
            // 200 con la cuadrícula vacía) no es un crucigrama: se descarta.
            savedState.placements?.length > 0 &&
            savedState.courseId === course.id &&
            savedState.guideId === guideNumber
          ) {
            console.log('Restoring crossword from localStorage')
            setGrid(savedState.grid)
            setPlacements(savedState.placements)
            setThisGuidePath(`/${lang}/${pathPrefix}/${pathSuffix}`)

            inputRefs.current = savedState.grid.map(() => [])
            setIsLoading(false)
            return
          } else {
            console.log('Saved crossword state is for a different puzzle. Fetching new one.')
            fetchAndSetNewCrossword()
          }
        } catch (e) {
          console.error("Failed to parse or use saved crossword state:", e)
          localStorage.removeItem(storageKey)
          fetchAndSetNewCrossword()
        }
      } else {
        fetchAndSetNewCrossword()
      }
    
    }
    loadCrossword()
  }, [course, guideNumber, address, session, ready, mismatch, lang, pathPrefix, pathSuffix, authedGet, puzzleRetry])

  // R-#19: un puntero que se suelta fuera de la rejilla termina el arrastre igual.
  useEffect(() => {
    const stopDragging = () => { draggingRef.current = false }
    window.addEventListener('pointerup', stopDragging)
    window.addEventListener('pointercancel', stopDragging)
    return () => {
      window.removeEventListener('pointerup', stopDragging)
      window.removeEventListener('pointercancel', stopDragging)
    }
  }, [])

  // New useEffect for robust navigation
  useEffect(() => {
    if (activeCell.row === -1 || !inputRefs.current[activeCell.row]?.[activeCell.col]) return
    // Mientras se arrastra no se enfoca (en móvil abriría el teclado en cada celda).
    if (draggingRef.current) return
    inputRefs.current[activeCell.row][activeCell.col]?.focus()
  }, [activeCell, direction]) // Re-run when direction changes too


  const handleCellClick = (row: number, col: number, opts: { keepDirection?: boolean } = {}) => {
    const newActiveCell = { row, col }
    if (activeCell.row === row && activeCell.col === col) {
      const cell = grid[row][col]
      // Sin `keepDirection`: tocar la misma celda alterna horizontal/vertical.
      // Al arrastrar se conserva la dirección de la palabra que se está marcando.
      if (cell.belongsToWords.length > 1 && !opts.keepDirection) {
        setDirection(d => d === 'across' ? 'down' : 'across')
      }
    } else {
      const cell = grid[row][col]
      const words = cell.belongsToWords
      if (words.length > 0) {
        const firstWord = placements.find(p => p.number === words[0])
        if (firstWord) {
          setDirection(firstWord.direction)
        }
      }
    }
    setActiveCell(newActiveCell)
  }

  /**
   * Guarda el avance en el dispositivo. R-#19: lo comparten la escritura con el
   * teclado físico y con el teclado en pantalla del teléfono.
   */
  const persistGrid = (nextGrid: Cell[][]) => {
    if (!course || guideNumber <= 0) return
    localStorage.setItem(
      `crossword-state-${address || 'anon'}`,
      JSON.stringify({ grid: nextGrid, placements, courseId: course.id, guideId: guideNumber }),
    )
  }

  /** Siguiente celda escribible en la dirección actual, o null si no hay. */
  const nextCell = (row: number, col: number): { row: number; col: number } | null => {
    let nextRow = row
    let nextCol = col
    do {
      if (direction === 'across') nextCol++
      else nextRow++
      if (!grid[nextRow] || !grid[nextRow][nextCol]) return null
    } while (
      grid[nextRow][nextCol].isBlocked ||
      (grid[nextRow][nextCol].userInput !== '' && grid[nextRow][nextCol].userInput !== undefined)
    )
    return { row: nextRow, col: nextCol }
  }

  /** Celda anterior escribible en la dirección actual (para ⌫). */
  const previousCell = (row: number, col: number): { row: number; col: number } | null => {
    let prevRow = row
    let prevCol = col
    do {
      if (direction === 'across') prevCol--
      else prevRow--
    } while (prevRow >= 0 && prevCol >= 0 && grid[prevRow]?.[prevCol]?.isBlocked)
    return prevRow >= 0 && prevCol >= 0 && grid[prevRow]?.[prevCol] ? { row: prevRow, col: prevCol } : null
  }

  /** Escribe una letra en la celda activa y avanza (teclado en pantalla). */
  const typeLetter = (letter: string) => {
    const { row, col } = activeCell
    if (row < 0 || !grid[row]?.[col] || grid[row][col].isBlocked) return
    const newGrid = grid.map((r) => r.map((c) => ({ ...c })))
    newGrid[row][col].userInput = letter.toUpperCase().slice(-1)
    setGrid(newGrid)
    persistGrid(newGrid)
    const next = nextCell(row, col)
    if (next) setActiveCell(next)
  }

  /** ⌫ del teclado en pantalla: borra la celda o retrocede y borra. */
  const deleteLetter = () => {
    const { row, col } = activeCell
    if (row < 0 || !grid[row]?.[col] || grid[row][col].isBlocked) return
    const target = grid[row][col].userInput ? { row, col } : previousCell(row, col)
    if (!target) return
    const newGrid = grid.map((r) => r.map((c) => ({ ...c })))
    newGrid[target.row][target.col].userInput = ''
    setGrid(newGrid)
    persistGrid(newGrid)
    setActiveCell(target)
  }

  /** R-#19: pulsar una pista enfoca su primera casilla (lo inverso al resaltado). */
  const selectClue = (placement: WordPlacement) => {
    setDirection(placement.direction)
    setActiveCell({ row: placement.row, col: placement.col })
    inputRefs.current[placement.row]?.[placement.col]?.focus()
  }

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>, row: number, col: number) => {
    if (e.key === 'Backspace' && grid[row][col].userInput === '') {
      e.preventDefault()
      const prev = previousCell(row, col)
      if (prev) setActiveCell(prev)
    }
  }

  const handleInputChange = (
    e: React.ChangeEvent<HTMLInputElement>,
    row: number,
    col: number,
  ) => {
    const value = e.target.value.toUpperCase()
    const newGrid = grid.map((r) => r.map((c) => ({ ...c })))
    newGrid[row][col].userInput = value.slice(-1) // Take only the last character
    setGrid(newGrid)
    persistGrid(newGrid)

    if (value.length > 0) {
      const next = nextCell(row, col)
      if (next) setActiveCell(next)
    }
  }

  const isPuzzleCompleted = () => {
    if (grid.length === 0) return false
    return grid.every((row) =>
      row.every((cell) => cell.isBlocked || cell.userInput !== ''),
    )
  }

  const handleSubmit = async () => {
    if (!course) return
    setIsSubmitting(true)
    setFlashSuccess('')
    setFlashError('')
    setFlashWarning('')
    setScholarshipTx('')
    setCredentialEarned(false)
    setCredentialUserId(null)

    const locale = lang === 'en' ? 'en' : 'es'
    const payload = {
      courseId: +course.id,
      guideId: guideNumber,
      lang: lang,
      grid: grid,
      placements: placements,
      walletAddress: address || '0x0',
    }

    try {
      // The server bounds the chain calls (~15 s) and answers even when the
      // scholarship cannot be paid (F-#295); this client deadline only keeps the
      // button from waiting forever if the site itself stops answering.
      const response = await authedPost<any>('/api/check-crossword', payload, { timeout: 45000 })

      const uiMsg = {
        es: { problemWords: 'Problema(s) con la(s) palabra(s) ' },
        en: { problemWords: 'Problem(s) with word(s) ' },
      }

      if (response.data.mistakesInCW?.length > 0) {
        setFlashError(
          uiMsg[locale].problemWords +
            response.data.mistakesInCW.join(', ') +
            '\n' +
            (response.data.message || ''),
        )
      } else {
        if (course && guideNumber > 0) {
            const storageKey = `crossword-state-${address || 'anon'}`
            localStorage.removeItem(storageKey)
            console.log("Crossword completed. Cleared saved state.")
        }
        
        if (myGuide) {
          // @ts-ignore
          myGuide.completed = true
        }
        // F-#295: a credited guide whose scholarship could not be paid is a
        // warning, not a success: the server's message says it will be retried.
        if (response.data.scholarship === 'pending') {
          setFlashWarning(response.data.message || '')
        } else {
          setFlashSuccess(response.data.message || '')
        }

        console.log('[metrics] Game completion tracked server-side')

        if (response.data.scholarshipResult) {
          setScholarshipTx(response.data.scholarshipResult)
        }
        if (response.data.credentialMinted) {
          setCredentialEarned(true)
          setCredentialUserId(response.data.credentialUserId)
        }
      }
    } catch (error: any) {
      // R-#311: el servidor no tiene las respuestas de **este** crucigrama (se sirvió
      // otro después, desde otra pestaña o desde otra guía). No se gastó el intento:
      // se descarta el tablero guardado y se ofrece recargarlo, en vez de dejar las
      // respuestas correctas marcadas como incorrectas.
      if (error?.response?.status === 409) {
        if (course && guideNumber > 0) {
          localStorage.removeItem(`crossword-state-${address || 'anon'}`)
        }
        setGrid([])
        setPlacements([])
        setPuzzleError(error.response.data?.error || uiMsg[locale].puzzleStale)
        return
      }
      // Only a device that is really offline (or a request that never reached the
      // server) is kept for later: a slow server must end in a visible error with
      // a retry, never in "you are offline" (F-#295 §3.2).
      const online = typeof navigator === 'undefined' ? true : navigator.onLine
      if (shouldQueueSubmission(online, error)) {
        try {
          // R-#242: la marca `offlineSavedAt` (y la ruta, para el aviso) le dicen al
          // servidor que esta entrega se guardó sin conexión, para que deje el
          // resultado también en la campana (`notifications`): la cola se drena
          // cuando el estudiante puede ya no estar en esta página.
          await enqueue('/api/check-crossword', {
            ...payload,
            offlineSavedAt: Date.now(),
            guidePath: `/${lang}/${pathPrefix}/${pathSuffix}/test`,
          })
          // R-#242: sin conexión el servidor no puede decir si el perfil llega a
          // los 50 puntos que exige la beca. Con el último puntaje guardado se
          // avisa **antes** de encolar, en vez de descubrirlo al reconectar.
          const knownScore = getProfileScore()
          setFlashWarning(
            profileScoreBelowMinimum(knownScore)
              ? uiMsg[locale].offlineQueuedLowScore
                  .replace('{{0}}', String(knownScore))
                  .replace('{{1}}', String(MIN_PROFILE_SCORE_FOR_SCHOLARSHIP))
              : uiMsg[locale].offlineQueued,
          )
          return
        } catch (queueError) {
          console.error('No se pudo encolar la respuesta:', queueError)
        }
      }
      console.error(error)
      setFlashError(
        error?.response?.data?.error ||
          (error?.code === 'ECONNABORTED' ? uiMsg[locale].submitTimeout : error?.message),
      )
    } finally {
      setIsSubmitting(false)
    }
  }

  const locale = lang === 'en' ? 'en' : 'es'
  const uiMsg = {
    es: {
      across: 'Horizontal',
      connectWallet: 'Conectar billetera',
      crossword: 'Crucigrama',
      down: 'Vertical',
      returnGuide: 'Regresar a la guía',
      scholarshipPaid: 'La beca para este crucigrama ya ha sido pagada. Puedes resolverlo de nuevo, pero no recibirás otro pago.',
      scholarshipPaidPartial: 'Recibiste una beca. Aún puedes recibir la segunda.',
      scholarshipClaimable: 'Podrás reclamar la beca de esta guía al enviar la respuesta.',
      scholarshipPending: 'Puedes resolver el crucigrama, pero todavía no podrás reclamar la beca de esta guía.',
      scholarshipCooldown: 'Estás en un período de enfriamiento de 24 h. Puedes resolver el crucigrama, pero no recibirás beca.',
      scholarshipInsufficientFunds: 'No hay fondos suficientes en la bóveda de este curso para pagar la beca (las donaciones son bienvenidas). De todos modos puedes resolver este crucigrama para probar tu comprensión y avanzar hacia la certificación.',
      submitTimeout: 'El servidor tardó demasiado en responder. Tu respuesta no se guardó como pendiente: vuelve a enviarla.',
      sending: 'Enviando...',
      submit: 'Enviar respuesta',
      offlineQueued: 'Sin conexión: tu respuesta quedó guardada y se enviará sola cuando vuelvas a tener conexión.',
      offlineQueuedLowScore: 'Sin conexión: tu respuesta quedó guardada y se enviará sola cuando vuelvas a tener conexión. Ojo: tu perfil tiene {{0}} puntos y necesitas {{1}} o más para recibir beca; completa tu perfil y podrás reclamarla.',
      offlineRejected: 'No se pudo validar tu respuesta guardada: {{0}}',
      offlineNeedsSignIn: 'Tu respuesta guardada sigue esperando: vuelve a firmar y se enviará sola.',
      offlinePending: 'respuesta(s) guardada(s) sin conexión, pendiente(s) de enviar.',
      offlineNoPuzzle: 'Sin conexión no hay un crucigrama guardado para esta guía. Ábrelo una vez con conexión (o descarga el curso) y vuelve a intentarlo.',
      puzzleUnavailable: 'No se pudo cargar el crucigrama de esta guía. {{0}}',
      puzzleStale:
        'El crucigrama en pantalla ya no es el último de tu cuenta. Vuelve a cargarlo y resuelve el nuevo: no se gastó ningún intento.',
      puzzleRetry: 'Reintentar',
      prevWord: 'Pista anterior',
      nextWord: 'Pista siguiente',
      returnCourse: 'Regresar a los contenidos del curso',
      deleteLetter: 'Borrar letra',
      progress: 'Progreso',
      progressDetail: '{{0}} de {{1}} letras',
    },
    en: {
      across: 'Across',
      connectWallet: 'Connect Wallet',
      crossword: 'Crossword Puzzle',
      down: 'Down',
      returnGuide: 'Return to guide',
      scholarshipPaid: 'The scholarship for this crossword has already been paid. You can solve it again, but you will not receive another payment.',
      scholarshipPaidPartial: 'Received one scholarship but you can receive a second one.',
      scholarshipClaimable: 'You will be able to claim this guide’s scholarship when you submit your answer.',
      scholarshipPending: 'You can solve the crossword, but you will not be able to claim this guide’s scholarship yet.',
      scholarshipCooldown: 'You are in a 24h cooldown period. You can solve the puzzle but you will not receive scholarship.',
      scholarshipInsufficientFunds: 'There are not enough funds in the vault of this course to pay scholarship (donations are welcome). Anyway you can solve this puzzle to test your understanding and advance to receive a certification.',
      submitTimeout: 'The server took too long to answer. Your answer was not saved as pending: please submit it again.',
      sending: 'Sending...',
      submit: 'Submit answer',
      offlineQueued: 'You are offline: your answer was saved and will be sent automatically when the connection returns.',
      offlineQueuedLowScore: 'You are offline: your answer was saved and will be sent automatically when the connection returns. Note: your profile has {{0}} points and you need {{1}} or more to receive a scholarship; complete your profile and you will be able to claim it.',
      offlineRejected: 'Your saved answer could not be validated: {{0}}',
      offlineNeedsSignIn: 'Your saved answer is still waiting: sign in again and it will be sent.',
      offlinePending: 'answer(s) saved offline, waiting to be sent.',
      offlineNoPuzzle: 'You are offline and there is no saved crossword for this guide. Open it once with a connection (or download the course) and try again.',
      puzzleUnavailable: 'The crossword for this guide could not be loaded. {{0}}',
      puzzleStale:
        'The puzzle on screen is no longer the latest one in your account. Reload it and solve the new one: no attempt was used up.',
      puzzleRetry: 'Try again',
      prevWord: 'Previous clue',
      nextWord: 'Next clue',
      returnCourse: 'Return to course contents',
      deleteLetter: 'Delete letter',
      progress: 'Progress',
      progressDetail: '{{0}} of {{1}} letters',
    },
  }

  // R-#242: cuando la cola reproduce una respuesta guardada y el servidor la
  // rechaza (p. ej. perfil por debajo de 50 puntos), la página lo cuenta. Antes el
  // motivo se quedaba en la cola y el usuario no se enteraba.
  // Si el rechazo es por sesión (401/403) la respuesta **no** se descarta: se dice que
  // hay que volver a firmar (decisión del operador, 2026-09-25,
  // https://github.com/pasosdeJesus/learn.tg/issues/234 §4.9).
  useEffect(() => {
    if (!lastRejection?.url.includes('check-crossword')) return
    setFlashWarning(
      lastRejection.needsSignIn
        ? uiMsg[locale].offlineNeedsSignIn
        : uiMsg[locale].offlineRejected.replace(
            '{{0}}',
            lastRejection.message || `HTTP ${lastRejection.status}`,
          ),
    )
    clearLastRejection()
  }, [lastRejection, locale, clearLastRejection])

  if (loading || isLoading) {
    return <div className="p-10 mt-10">{t('loading')}</div>
  }

  if (error) {
    return <div className="p-10 mt-10">{t('error')}{error}</div>
  }

  if (!course || !myGuide) {
    return <div className="p-10 mt-10">{t('notFound')}</div>
  }

  // R-#314: no se bloquea el crucigrama por falta de billetera ni de sesión; se
  // puede resolver y el aviso prominente de abajo dice si podrá reclamar la beca.
  // Sólo un login parcial (sesión y billetera local distintas) detiene la página.
  if (
    session &&
    session.address &&
    address &&
    session.address.toLowerCase() !== address.toLowerCase()
  ) {
    return <div className="mt-40">{uiMsg[locale].connectWallet}</div>
  }

  const acrossClues = Array.isArray(placements) ? 
    placements.filter((p) => p.direction === 'across') : []
  const downClues = Array.isArray(placements) ? 
    placements.filter((p) => p.direction === 'down') : []

  // R-#19: la pista de la palabra activa, para mostrarla junto a la rejilla en
  // móvil. Sin celda activa se muestra la primera palabra (sin enfocar nada, para
  // no abrir el teclado al cargar).
  // La API no envía las respuestas: `placement.word` es '-' (len 1) a propósito.
  // La extensión de una palabra se deduce de la cuadrícula: celdas consecutivas
  // desde su inicio que la incluyen en `belongsToWords`. Usar `p.word.length` hacía
  // que sólo la primera casilla de cada palabra la identificara: al tocar cualquier
  // otra letra (p. ej. la 2.ª de `afraid`) la pista activa no cambiaba (2026-12-13).
  const wordLength = (p: WordPlacement): number => {
    let len = 0
    let r = p.row
    let c = p.col
    while (
      grid[r]?.[c] &&
      !grid[r][c].isBlocked &&
      (grid[r][c].belongsToWords || []).includes(p.number)
    ) {
      len++
      if (p.direction === 'across') c++
      else r++
    }
    return len
  }

  const activeWord = (() => {
    if (!Array.isArray(placements) || placements.length === 0) return null
    if (activeCell.row < 0) return placements[0]
    const found = placements.find((p) => {
      if (p.direction !== direction) return false
      const len = wordLength(p)
      const endRow = p.direction === 'down' ? p.row + len - 1 : p.row
      const endCol = p.direction === 'across' ? p.col + len - 1 : p.col
      return (
        activeCell.row >= Math.min(p.row, endRow) &&
        activeCell.row <= Math.max(p.row, endRow) &&
        activeCell.col >= Math.min(p.col, endCol) &&
        activeCell.col <= Math.max(p.col, endCol)
      )
    })
    return found ?? placements[0]
  })()

  // R-#19: ‹ › recorren todas las pistas en orden de lectura (horizontales y
  // verticales), no sólo las de la dirección actual.
  const goToWord = (delta: number) => {
    if (!Array.isArray(placements) || placements.length === 0 || !activeWord) return
    const list = [...placements].sort((a, b) =>
      a.number !== b.number ? a.number - b.number : a.direction.localeCompare(b.direction),
    )
    const index = list.findIndex(
      (p) => p.number === activeWord.number && p.direction === activeWord.direction,
    )
    const next = list[(index + delta + list.length) % list.length]
    setDirection(next.direction)
    setActiveCell({ row: next.row, col: next.col })
  }
  const isActiveClue = (placement: WordPlacement) =>
    Boolean(activeWord && activeWord.number === placement.number && activeWord.direction === placement.direction)

  // R-#19: cabecera con progreso, como en el diseño de referencia.
  // Cuenta sólo casillas jugables: las negras no son letras que falten.
  const playableCells = grid.flat().filter((cell) => cell && !cell.isBlocked)
  const filledCells = playableCells.filter((cell) => cell.userInput !== '')
  const progressPct = playableCells.length > 0 ? Math.round((filledCells.length / playableCells.length) * 100) : 0

  // R-#314: ¿podrá reclamar la beca de esta guía? Lo que exige el servidor:
  // billetera, sesión, fondos suficientes en la bóveda del curso, perfil ≥ 50
  // puntos y que la bóveda no esté en enfriamiento (canSubmit).
  const hasWallet = !!address
  const hasSession = !!session
  const vaultKnown = sData.vaultBalance !== null || sData.vaultBalanceSlearn !== null
  // `amountPerGuide`/`amountPerGuideSlearn` sólo son > 0 cuando la bóveda alcanza
  // a pagar al menos una beca; un saldo menor no sirve aunque sea > 0.
  const vaultCanPay =
    (sData.scholarshipPerGuide ?? 0) > 0 || (sData.scholarshipPerGuideSlearn ?? 0) > 0
  const vaultInsufficient = hasWallet && hasSession && vaultKnown && !vaultCanPay
  const profileScore = sData.profileScore
  const profileOk =
    profileScore !== null && profileScore >= MIN_PROFILE_SCORE_FOR_SCHOLARSHIP
  const inCooldown =
    hasWallet && hasSession && vaultKnown && vaultCanPay && profileOk && sData.canSubmit === false
  const canClaimScholarship =
    hasWallet && hasSession && vaultKnown && vaultCanPay && profileOk && sData.canSubmit === true
  const blueScholarshipNotice = inCooldown || vaultInsufficient

  return (
    <>
      <MaintenanceBanner />
      <div className="mt-8 pt-2 dark:bg-gray-100 dark:text-gray-800">
        <div className="container p-2 px-3 sm:px-8 md:px-16 mx-auto pt-16 space-y-1">
          <h3 className="pb-1 text-1xl font-bold md:text-1xl text-center">
            {locale === 'en' ? 'Course: ' : 'Curso: '}{course.titulo}
          </h3>
        </div>
        <h1 className="py-3 px-3 sm:px-16 text-[1.5rem] sm:text-[2rem] font-bold text-left">
          {locale === 'en' ? 'Guide' : 'Guía'}
          &nbsp;
          <span>{guideNumber}</span>: {myGuide.titulo}
          {myGuide.completed ? ' ✅' : ''}
          {myGuide.receivedScholarship ? ' 💵' : ''}
          {myGuide.receivedSlearnScholarship ? <img src="/img/slearn-icon.svg" alt="SLEARN" className="w-15 h-15 inline align-middle" /> : ''}
        </h1>
        <div className="space-y-6">
          <div className="grid lg:grid-cols-3 gap-6">
            <div className="lg:col-span-2 min-w-0">
              <Card>
                <CardHeader>
                  <CardTitle className="flex items-center justify-between">
                    <div>{uiMsg[locale].crossword}</div>
                    <Button
                      onClick={handleSubmit}
                      disabled={isSubmitting || !isPuzzleCompleted() || (myGuide.receivedScholarship && myGuide.receivedSlearnScholarship)}
                    >
                      {isSubmitting ? uiMsg[locale].sending : uiMsg[locale].submit}
                    </Button>
                  </CardTitle>
                  {/* R-#19: progreso en la cabecera (diseño de referencia). */}
                  <div className="pt-2" data-testid="crossword-progress">
                    <div className="mb-1 flex items-baseline justify-between text-xs">
                      <span className="font-semibold uppercase opacity-70">{uiMsg[locale].progress}</span>
                      <span
                        className="tabular-nums"
                        aria-live="polite"
                        data-testid="crossword-progress-text"
                      >
                        {uiMsg[locale].progressDetail
                          .replace('{{0}}', String(filledCells.length))
                          .replace('{{1}}', String(playableCells.length))}
                        {' · '}
                        {progressPct}%
                      </span>
                    </div>
                    <div
                      className="h-1.5 w-full overflow-hidden rounded bg-muted"
                      role="progressbar"
                      aria-label={uiMsg[locale].progress}
                      aria-valuenow={progressPct}
                      aria-valuemin={0}
                      aria-valuemax={100}
                    >
                      <div
                        className="h-full bg-blue-500 transition-all duration-300"
                        style={{ width: `${progressPct}%` }}
                      />
                    </div>
                  </div>
                  {myGuide.receivedScholarship && myGuide.receivedSlearnScholarship && (
                    <div className="p-4 mb-4 text-sm text-blue-700 bg-blue-100 rounded-lg dark:bg-blue-200 dark:text-blue-800">
                      {uiMsg[locale].scholarshipPaid}
                    </div>
                  )}
                  {((myGuide.receivedScholarship && !myGuide.receivedSlearnScholarship) || (!myGuide.receivedScholarship && myGuide.receivedSlearnScholarship)) && (
                    <div className="p-4 mb-4 text-sm text-yellow-700 bg-yellow-100 rounded-lg dark:bg-yellow-200 dark:text-yellow-800">
                      {uiMsg[locale].scholarshipPaidPartial || 'Received one scholarship but you can receive a second one.'}
                    </div>
                  )}
                  {/* R-#314: aviso prominente, igual que el de beca ya pagada, antes de
                      empezar a llenar: el crucigrama se puede resolver sin billetera y
                      esto dice si al enviar habrá beca, y qué falta. */}
                  {!(myGuide.receivedScholarship && myGuide.receivedSlearnScholarship) && (
                    <div
                      data-testid="scholarship-status"
                      data-state={
                        canClaimScholarship
                          ? 'claimable'
                          : inCooldown
                            ? 'cooldown'
                            : vaultInsufficient
                              ? 'insufficient-funds'
                              : 'pending'
                      }
                      role="status"
                      aria-live="polite"
                      className={cn(
                        'p-4 mb-4 text-sm rounded-lg break-all whitespace-pre-wrap',
                        canClaimScholarship
                          ? 'text-green-700 bg-green-100 dark:bg-green-200 dark:text-green-800'
                          : blueScholarshipNotice
                            ? 'text-blue-700 bg-blue-100 dark:bg-blue-200 dark:text-blue-800'
                            : 'text-yellow-700 bg-yellow-100 dark:bg-yellow-200 dark:text-yellow-800',
                      )}
                    >
                      <p className="font-semibold">
                        {canClaimScholarship
                          ? uiMsg[locale].scholarshipClaimable
                          : inCooldown
                            ? uiMsg[locale].scholarshipCooldown
                            : vaultInsufficient
                              ? uiMsg[locale].scholarshipInsufficientFunds
                              : uiMsg[locale].scholarshipPending}
                      </p>
                      {!canClaimScholarship && !blueScholarshipNotice && (
                        <ul className="mt-1 list-disc pl-5 space-y-0.5">
                          {!hasWallet && (
                            <li data-testid="scholarship-missing-wallet">
                              {locale === 'es'
                                ? 'Falta tu billetera: créala en esta página o conecta una.'
                                : 'Missing wallet: create one on this page or connect one.'}
                            </li>
                          )}
                          {hasWallet && !hasSession && (
                            <li data-testid="scholarship-missing-session">
                              {locale === 'es'
                                ? 'Falta iniciar sesión con tu billetera.'
                                : 'Sign in with your wallet first.'}
                            </li>
                          )}
                          {!vaultKnown && (
                            <li data-testid="scholarship-vault-unknown">
                              {locale === 'es'
                                ? 'Comprobando el fondo del curso…'
                                : 'Checking the course fund…'}
                            </li>
                          )}
                          {hasWallet && hasSession && profileScore !== null && !profileOk && (
                            <li data-testid="scholarship-missing-profile">
                              {locale === 'es'
                                ? `Falta completar tu perfil: tienes ${profileScore} de ${MIN_PROFILE_SCORE_FOR_SCHOLARSHIP} puntos.`
                                : `Complete your profile first: you have ${profileScore} of ${MIN_PROFILE_SCORE_FOR_SCHOLARSHIP} points.`}
                            </li>
                          )}
                        </ul>
                      )}
                    </div>
                  )}

                  {flashError && (
                    <div
                      className="p-4 mb-4 text-sm text-red-700 bg-red-100 rounded-lg dark:bg-red-200 dark:text-red-800 break-all whitespace-pre-wrap"
                      onClick={() => setFlashError('')}
                    >
                      {flashError}
                    </div>
                  )}
                   {flashWarning != '' && (
                    <div
                      className="p-4 mb-4 text-sm text-yellow-700 bg-yellow-100 rounded-lg dark:bg-yellow-200 dark:text-yellow-800 break-all whitespace-pre-wrap"
                      onClick={() => setFlashWarning('')}
                    >
                      {flashWarning}
                    </div>
                  )}
                  {flashSuccess != '' && (
                    <div
                      className="p-4 mb-4 text-sm text-green-700 bg-green-100 rounded-lg dark:bg-green-200 dark:text-green-800 break-all whitespace-pre-wrap"
                      onClick={() => setFlashSuccess('')}
                    >
                      {flashSuccess}
                    </div>
                  )}
                  {pending > 0 && (
                    <div
                      data-testid="offline-pending"
                      className="p-3 mb-4 text-sm text-amber-800 bg-amber-100 rounded-lg"
                    >
                      {pending} {uiMsg[locale].offlinePending}
                    </div>
                  )}
                  {credentialEarned && (
                    <div className="p-4 mb-4 text-sm text-blue-700 bg-blue-100 rounded-lg dark:bg-blue-200 dark:text-blue-800">
                      🎓 {t('credentialEarnedPrefix')}{' '}
                      {credentialUserId ? (
                        <Link href={`/${lang}/user/${credentialUserId}`} className="underline font-semibold hover:text-blue-900">
                          {t('credentialEarnedLink')}
                        </Link>
                      ) : (
                        t('credentialEarnedLink')
                      )}
                    </div>
                  )}
                  {scholarshipTx && (
                    <div className="p-4 mb-4 text-sm text-green-700 bg-green-100 rounded-lg dark:bg-green-200 dark:text-green-800 break-all">
                      <a
                        href={`${process.env.NEXT_PUBLIC_EXPLORER_TX}${scholarshipTx}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="underline"
                      >
                        {scholarshipTx}
                      </a>
                    </div>
                  )}
                </CardHeader>
                <CardContent>
                  {placements.length === 0 && (
                    <div
                      data-testid="puzzle-unavailable"
                      className="flex flex-col items-center gap-3 p-6 text-center"
                    >
                      <p className="text-sm text-red-700 dark:text-red-800">
                        {puzzleError || uiMsg[locale].offlineNoPuzzle}
                      </p>
                      <Button
                        onClick={() => {
                          setPuzzleError('')
                          setPuzzleRetry((n) => n + 1)
                        }}
                      >
                        {uiMsg[locale].puzzleRetry}
                      </Button>
                    </div>
                  )}
                  <div
                    className="grid gap-1 sm:gap-1.5 p-2 sm:p-4 bg-muted rounded-lg touch-none select-none mx-auto w-full max-w-[26rem] lg:max-w-[30rem] overflow-hidden"
                    data-testid="crossword-grid"
                    style={{ gridTemplateColumns: `repeat(${grid[0]?.length ?? 1}, minmax(0, 1fr))` }}
                  >
                    {grid.flatMap((row, rowIndex) =>
                      row.map((cell, colIndex) => {
                          const isActive = activeCell.row === rowIndex && activeCell.col === colIndex;
                          return (
                            <div
                              key={`${rowIndex}-${colIndex}`}
                              className={cn(
                                'min-w-0 aspect-square border border-border relative overflow-hidden',
                                !cell || cell.isBlocked ? 'bg-black' : 'bg-white dark:bg-background',
                                { 'outline outline-2 outline-blue-500 z-10': isActive }
                              )}
                              onPointerDown={() => {
                                if (cell?.isBlocked) return
                                draggingRef.current = true
                                handleCellClick(rowIndex, colIndex)
                              }}
                              onPointerEnter={() => {
                                if (!draggingRef.current || cell?.isBlocked) return
                                handleCellClick(rowIndex, colIndex, { keepDirection: true })
                              }}
                              onPointerUp={() => {
                                draggingRef.current = false
                              }}
                            >
                              {cell && !cell.isBlocked && (
                                <>
                                  {cell.number && (
                                    <span className="absolute top-0 left-0 text-xs font-bold leading-none p-0.5">
                                      {cell.number}
                                    </span>
                                  )}
                                  <input
                                    ref={el => {
                                      if (inputRefs.current[rowIndex]) {
                                        inputRefs.current[rowIndex][colIndex] = el;
                                      }
                                    }}
                                    type="text"
                                    inputMode="none"
                                    autoComplete="off"
                                    autoCorrect="off"
                                    autoCapitalize="characters"
                                    enterKeyHint="next"
                                    spellCheck={false}
                                    value={cell.userInput}
                                    onChange={(e) =>
                                      handleInputChange(e, rowIndex, colIndex)
                                    }
                                    onKeyDown={(e) => handleKeyDown(e, rowIndex, colIndex)}
                                    onFocus={(e) => {
                                      e.currentTarget.select()
                                      if (activeCell.row !== rowIndex || activeCell.col !== colIndex) {
                                        setActiveCell({ row: rowIndex, col: colIndex })
                                      }
                                    }}
                                    data-row={rowIndex}
                                    data-col={colIndex}
                                    className="w-full h-full p-0 text-center text-base leading-none font-bold border-none outline-none bg-transparent"
                                    maxLength={1}
                                  />
                                </>
                              )}
                            </div>
                          )
                        }),
                    )}
                  </div>

                  {/* R-#19: la pista activa bajo la rejilla (sólo móvil/tableta).
                      Va después para que su alto no mueva las celdas al cambiar de
                      pista, ni siquiera mientras se arrastra. */}
                  {activeWord && grid.length > 0 && (
                    <div className="lg:hidden mt-2 flex items-stretch gap-2" data-testid="active-clue">
                      <Button
                        variant="outline"
                        size="sm"
                        aria-label={uiMsg[locale].prevWord}
                        onClick={() => goToWord(-1)}
                        className="px-2"
                      >
                        ‹
                      </Button>
                      {/* Sin recorte: la pista completa se ve junto a la rejilla (R-#19). */}
                      <div
                        className="flex-1 min-w-0 flex flex-wrap items-baseline gap-x-1 rounded-md bg-muted px-2 py-1 text-sm"
                        data-testid="active-clue-text"
                      >
                        <span className="font-bold shrink-0">{activeWord.number}.</span>
                        <span className="min-w-0 break-words">{activeWord.clue}</span>
                        <span className="ml-auto shrink-0 text-[0.65rem] uppercase opacity-70">
                          {activeWord.direction === 'across' ? uiMsg[locale].across : uiMsg[locale].down}
                        </span>
                      </div>
                      <Button
                        variant="outline"
                        size="sm"
                        aria-label={uiMsg[locale].nextWord}
                        onClick={() => goToWord(1)}
                        className="px-2"
                      >
                        ›
                      </Button>
                    </div>
                  )}
                  {/* R-#19: teclado propio en pantalla; en móvil evita que el del
                      sistema suba la página y tape la pista. En escritorio se usa el
                      teclado físico. */}
                  <div className="lg:hidden mt-2 grid grid-cols-7 gap-1" data-testid="crossword-keypad">
                    {/* R-#19: la Ñ solo en español (hay respuestas como «enseñare»). */}
                    {keypadLetters(locale)
                      .map((letter) => (
                      <button
                        key={letter}
                        type="button"
                        onClick={() => typeLetter(letter)}
                        aria-label={letter}
                        className="h-9 rounded-md border border-border bg-white dark:bg-background text-sm font-semibold active:bg-muted"
                      >
                        {letter}
                      </button>
                    ))}
                    <button
                      type="button"
                      onClick={deleteLetter}
                      aria-label={uiMsg[locale].deleteLetter}
                      className="h-9 col-span-2 rounded-md border border-border bg-white dark:bg-background text-sm font-semibold active:bg-muted"
                    >
                      ⌫
                    </button>
                  </div>
                </CardContent>
              </Card>
            </div>

            <div className="space-y-4">
              {/* R-#19 (2026-12-13): las pistas están siempre visibles, también en
                  móvil. Antes había un botón "Show clues / Hide clues" y la lista
                  empezaba plegada; el operador prefirió que se presenten todas. */}
              <div className="space-y-4" data-testid="clue-lists">
                <Card>
                  <CardHeader>
                    <CardTitle>{uiMsg[locale].across}</CardTitle>
                  </CardHeader>
                  <CardContent className="space-y-2">
                    {acrossClues.map((placement) => (
                      <button
                        type="button"
                        onClick={() => selectClue(placement)}
                        key={`across-${placement.number}`}
                        className={cn(
                          'block w-full text-left text-sm rounded px-1 -mx-1 hover:bg-muted',
                          isActiveClue(placement) && 'bg-blue-50 dark:bg-blue-900/30',
                        )}
                      >
                        <span className="font-bold">{placement.number}.</span> {placement.clue}
                      </button>
                    ))}
                  </CardContent>
                </Card>

                <Card>
                  <CardHeader>
                    <CardTitle>{uiMsg[locale].down}</CardTitle>
                  </CardHeader>
                  <CardContent className="space-y-2">
                    {downClues.map((placement) => (
                      <button
                        type="button"
                        onClick={() => selectClue(placement)}
                        key={`down-${placement.number}`}
                        className={cn(
                          'block w-full text-left text-sm rounded px-1 -mx-1 hover:bg-muted',
                          isActiveClue(placement) && 'bg-blue-50 dark:bg-blue-900/30',
                        )}
                      >
                        <span className="font-bold">{placement.number}.</span> {placement.clue}
                      </button>
                    ))}
                  </CardContent>
                </Card>
              </div>
            </div>
          </div>
        </div>
        {/* R-#19: regreso a la guía y a los contenidos del curso, también en móvil. */}
        <div className="mt-12 flex flex-col sm:flex-row items-center justify-center gap-3 px-3 sm:px-0">
          <Button asChild>
            <a className="text-primary-foreground!" href={thisGuidePath}>
              {uiMsg[locale].returnGuide}
            </a>
          </Button>
          {coursePath && (
            <Button asChild variant="outline">
              <a href={coursePath}>{uiMsg[locale].returnCourse}</a>
            </Button>
          )}
        </div>
      </div>

      <div>&nbsp;</div>
    </>
  )
}
