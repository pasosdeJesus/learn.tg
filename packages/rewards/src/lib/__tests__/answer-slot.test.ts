import { describe, it, expect } from 'vitest'
import {
  ANSWER_SLOT_MAX_GUIDES,
  LEGACY_ANSWER_SLOT_KEY,
  answerSlotKey,
  answersFromSlot,
  parseAnswerSlot,
  saveAnswersInSlot,
} from '../answer-slot.js'

const answers = [
  { clue: 'The budget is written before choosing the ___ .', answer: 'director' },
  { clue: 'Global Disciples covers ___ % of the GDT phase.', answer: 'zero' },
]

// Hueco de respuestas por guía (https://github.com/pasosdeJesus/learn.tg/issues/311).
describe('parseAnswerSlot', () => {
  it('lee el mapa nuevo', () => {
    const raw = JSON.stringify({ '10:4': [{ clue: 'una pista ___', answer: 'UNO' }] })
    expect(parseAnswerSlot(raw)).toEqual({ '10:4': [{ clue: 'una pista ___', answer: 'UNO' }] })
  })

  it('conserva el valor viejo bajo la clave *', () => {
    expect(parseAnswerSlot('UNO | DOS | TRES')).toEqual({
      [LEGACY_ANSWER_SLOT_KEY]: 'UNO | DOS | TRES',
    })
  })

  it('trata como viejo un JSON que no es un mapa', () => {
    expect(parseAnswerSlot('["UNO","DOS"]')).toEqual({
      [LEGACY_ANSWER_SLOT_KEY]: '["UNO","DOS"]',
    })
  })

  it('trata como viejo un JSON inválido en vez de perder el texto', () => {
    expect(parseAnswerSlot('{UNO | DOS')).toEqual({
      [LEGACY_ANSWER_SLOT_KEY]: '{UNO | DOS',
    })
  })

  it('descarta entradas con forma inválida', () => {
    const raw = JSON.stringify({
      '10:4': [{ clue: 'pista ___', answer: 'UNO' }, { clue: 'otra ___' }],
      '10:5': [{ clue: 'pista ___', answer: 'DOS' }],
      '10:6': 'texto suelto',
    })
    expect(parseAnswerSlot(raw)).toEqual({
      '10:5': [{ clue: 'pista ___', answer: 'DOS' }],
      '10:6': 'texto suelto',
    })
  })

  it('devuelve un mapa vacío sin valor', () => {
    expect(parseAnswerSlot(null)).toEqual({})
    expect(parseAnswerSlot(undefined)).toEqual({})
    expect(parseAnswerSlot('   ')).toEqual({})
  })
})

describe('answerSlotKey', () => {
  it('usa curso:guía', () => {
    expect(answerSlotKey(10, 4)).toBe('10:4')
  })

  it('rechaza identificadores que no son enteros positivos', () => {
    expect(answerSlotKey(10, 0)).toBeNull()
    expect(answerSlotKey(Number.NaN, 4)).toBeNull()
    expect(answerSlotKey(0, 4)).toBeNull()
  })
})

describe('answersFromSlot', () => {
  it('devuelve las respuestas de esa guía', () => {
    const raw = saveAnswersInSlot(null, 10, 4, answers)
    expect(answersFromSlot(raw, 10, 4)).toEqual(answers)
  })

  it('no devuelve las respuestas de otra guía', () => {
    const raw = saveAnswersInSlot(null, 10, 5, answers)
    expect(answersFromSlot(raw, 10, 4)).toBeNull()
  })

  it('no confunde el valor viejo con las respuestas de ninguna guía', () => {
    expect(answersFromSlot('UNO | DOS', 10, 4)).toBeNull()
    expect(answersFromSlot('UNO | DOS', 10, 1)).toBeNull()
  })

  it('devuelve null sin valor o con identificadores inválidos', () => {
    expect(answersFromSlot(null, 10, 4)).toBeNull()
    expect(answersFromSlot('{"10:4":[{"clue":"pista ___","answer":"UNO"}]}', 10, 0)).toBeNull()
  })
})

describe('saveAnswersInSlot', () => {
  it('guarda las respuestas emparejadas por la pista', () => {
    const raw = saveAnswersInSlot(null, 10, 4, answers)
    expect(JSON.parse(raw)).toEqual({ '10:4': answers })
  })

  it('conserva las respuestas de otras guías', () => {
    const first = saveAnswersInSlot(null, 10, 5, [{ clue: 'otra ___', answer: 'DOS' }])
    const second = saveAnswersInSlot(first, 10, 4, answers)

    expect(Object.keys(JSON.parse(second)).sort()).toEqual(['10:4', '10:5'])
    expect(answersFromSlot(second, 10, 5)).toEqual([{ clue: 'otra ___', answer: 'DOS' }])
    expect(answersFromSlot(second, 10, 4)).toEqual(answers)
  })

  it('actualiza la entrada de la misma guía sin duplicarla', () => {
    const first = saveAnswersInSlot(null, 10, 4, answers)
    const second = saveAnswersInSlot(first, 10, 4, [{ clue: 'nueva ___', answer: 'TRES' }])

    expect(Object.keys(JSON.parse(second))).toEqual(['10:4'])
    expect(answersFromSlot(second, 10, 4)).toEqual([{ clue: 'nueva ___', answer: 'TRES' }])
  })

  it('conserva el valor viejo mientras quepa', () => {
    const raw = saveAnswersInSlot('VIEJO | VALOR', 10, 4, answers)
    expect(parseAnswerSlot(raw)[LEGACY_ANSWER_SLOT_KEY]).toBe('VIEJO | VALOR')
    expect(answersFromSlot(raw, 10, 4)).toEqual(answers)
  })

  it('deja sólo las últimas N guías, empezando por desalojar el valor viejo', () => {
    let raw: string | null = 'VIEJO'
    for (let guide = 1; guide <= ANSWER_SLOT_MAX_GUIDES + 2; guide++) {
      raw = saveAnswersInSlot(raw, 10, guide, [{ clue: `pista ${guide} ___`, answer: `G${guide}` }])
    }
    const slot = JSON.parse(raw as string)

    expect(Object.keys(slot)).toHaveLength(ANSWER_SLOT_MAX_GUIDES)
    expect(slot[LEGACY_ANSWER_SLOT_KEY]).toBeUndefined()
    expect(answersFromSlot(raw, 10, 1)).toBeNull()
    expect(answersFromSlot(raw, 10, ANSWER_SLOT_MAX_GUIDES + 2)).toEqual([
      { clue: `pista ${ANSWER_SLOT_MAX_GUIDES + 2} ___`, answer: `G${ANSWER_SLOT_MAX_GUIDES + 2}` },
    ])
  })

  it('respeta un tope menor', () => {
    let raw: string | null = null
    for (let guide = 1; guide <= 4; guide++) {
      raw = saveAnswersInSlot(raw, 10, guide, [{ clue: 'pista ___', answer: `G${guide}` }], 2)
    }
    expect(Object.keys(JSON.parse(raw as string))).toEqual(['10:3', '10:4'])
  })

  it('sin curso o guía identificables conserva lo que había', () => {
    const raw = saveAnswersInSlot(saveAnswersInSlot(null, 10, 4, answers), 10, 0, [
      { clue: 'otra ___', answer: 'DOS' },
    ])
    expect(answersFromSlot(raw, 10, 4)).toEqual(answers)
  })

  it('sin respuestas conserva lo que había', () => {
    const raw = saveAnswersInSlot(saveAnswersInSlot(null, 10, 4, answers), 10, 4, [])
    expect(answersFromSlot(raw, 10, 4)).toEqual(answers)
  })
})
