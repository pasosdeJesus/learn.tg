// Hueco de respuestas del crucigrama, **por guía**
// (https://github.com/pasosdeJesus/learn.tg/issues/311).
//
// `GET /api/crossword` guarda en `billetera_usuario.answer_fib` las respuestas del
// crucigrama que acaba de servir y `POST /api/check-crossword` las compara con lo
// enviado. Antes era un solo hueco por billetera y **por posición**: si el estudiante
// abría la guía 5 y volvía a la 4 (que la página restaura del dispositivo, sin pedirla
// otra vez), su envío correcto se comparaba contra las respuestas de la guía 5, salía
// «Wrong answer» en todas las palabras y no podía cobrar la beca. Y aunque el hueco
// fuera de la misma guía, un segundo crucigrama (otra muestra de 5 preguntas) servido
// desde otra pestaña lo dejaba con las palabras en otro orden.
//
// El hueco pasa a ser un mapa JSON por par curso+guía —
// `{"10:4": [{"clue": "The budget is written ... ___ .", "answer": "director"}]}` — con
// las respuestas emparejadas **por la pista**, que es lo único que identifica una
// palabra en cualquier reparto del tablero. El valor anterior (texto libre
// `word | word | …`, que no es JSON) se conserva bajo la clave `*`: no se pierde, pero
// ninguna guía lo usa y el validador no puede confundirlo con respuestas reales.

import type { FillInTheBlank } from './guide-answers.js'

/** Guías cuyas respuestas se conservan por billetera (las más recientes). */
export const ANSWER_SLOT_MAX_GUIDES = 12

/** Clave del valor anterior al mapa: no pertenece a ninguna guía. */
export const LEGACY_ANSWER_SLOT_KEY = '*'

/** Una entrada del mapa: respuestas de una guía, o el texto viejo sin interpretar. */
export type AnswerSlotValue = string | FillInTheBlank[]

/** Mapa guardado en la columna. */
export type AnswerSlot = Record<string, AnswerSlotValue>

/** Clave del mapa para un par curso+guía, o `null` si alguno no es válido. */
export function answerSlotKey(courseId: number, guideId: number): string | null {
  const course = Number(courseId)
  const guide = Number(guideId)
  if (!Number.isInteger(course) || course <= 0) return null
  if (!Number.isInteger(guide) || guide <= 0) return null
  return `${course}:${guide}`
}

/** Respuestas (pista y solución) bien formadas, sin nada más. */
function answerEntries(value: unknown): FillInTheBlank[] | null {
  if (!Array.isArray(value)) return null
  const entries: FillInTheBlank[] = []
  for (const item of value) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return null
    const { clue, answer } = item as { clue?: unknown; answer?: unknown }
    if (typeof clue !== 'string' || typeof answer !== 'string') return null
    if (clue.trim() === '' || answer.trim() === '') return null
    entries.push({ clue, answer })
  }
  return entries.length > 0 ? entries : null
}

/**
 * Mapa de respuestas por guía a partir de lo que hay en la columna.
 *
 * Acepta el formato nuevo y el viejo. Un JSON que no tenga la forma esperada se
 * trata como viejo (bajo `*`): es preferible conservar el texto que descartarlo en
 * silencio.
 */
export function parseAnswerSlot(raw: unknown): AnswerSlot {
  if (typeof raw !== 'string') return {}
  const text = raw.trim()
  if (text === '') return {}

  if (text.startsWith('{')) {
    try {
      const parsed = JSON.parse(text)
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        const slot: AnswerSlot = {}
        for (const [key, value] of Object.entries(parsed)) {
          if (typeof value === 'string') {
            slot[key] = value
            continue
          }
          const entries = answerEntries(value)
          if (entries) slot[key] = entries
        }
        return slot
      }
    } catch {
      // No es JSON: es el valor viejo, se conserva abajo.
    }
  }

  return { [LEGACY_ANSWER_SLOT_KEY]: text }
}

/**
 * Respuestas guardadas para esa guía, o `null` si no hay (nunca servida, valor viejo,
 * u otra muestra del crucigrama que ya fue reemplazada).
 */
export function answersFromSlot(
  raw: unknown,
  courseId: number,
  guideId: number,
): FillInTheBlank[] | null {
  const key = answerSlotKey(courseId, guideId)
  if (!key) return null
  const value = parseAnswerSlot(raw)[key]
  if (!value || typeof value === 'string') return null
  return value
}

/**
 * Columna actualizada con las respuestas de esa guía. Conserva las demás entradas y
 * deja sólo las `max` más recientes (el orden de inserción del objeto JSON; la guía
 * recién servida queda al final).
 */
export function saveAnswersInSlot(
  raw: unknown,
  courseId: number,
  guideId: number,
  answers: FillInTheBlank[],
  max: number = ANSWER_SLOT_MAX_GUIDES,
): string {
  const slot = parseAnswerSlot(raw)
  const key = answerSlotKey(courseId, guideId)
  const entries = answerEntries(answers.map((item) => ({ clue: item.clue, answer: item.answer })))
  if (!key || !entries) {
    // Sin curso, guía o respuestas identificables no hay a qué asociarlas: se
    // conserva lo que había (el validador pedirá recargar) en vez de mezclarlas.
    return JSON.stringify(slot)
  }

  delete slot[key]
  slot[key] = entries

  const limit = Math.max(1, Number(max) || ANSWER_SLOT_MAX_GUIDES)
  const keys = Object.keys(slot)
  for (const old of keys.slice(0, Math.max(0, keys.length - limit))) {
    delete slot[old]
  }
  return JSON.stringify(slot)
}
