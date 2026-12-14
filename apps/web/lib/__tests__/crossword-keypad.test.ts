import { describe, it, expect } from 'vitest'
import { keypadLetters } from '../crossword-keypad'

// R-#19: el teclado del crucigrama incluye Ñ solo en español.
describe('crossword keypad letters', () => {
  it('includes Ñ in Spanish and not in English', () => {
    expect(keypadLetters('es')).toContain('Ñ')
    expect(keypadLetters('es')).toHaveLength(27)
    expect(keypadLetters('en')).not.toContain('Ñ')
    expect(keypadLetters('en')).toHaveLength(26)
  })
})
