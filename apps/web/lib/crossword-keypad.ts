/**
 * Teclado en pantalla del crucigrama (R-#19).
 *
 * En español incluye la **Ñ**: hay respuestas con ñ (`enseñare`). En inglés no hace
 * falta. El servidor pliega la ñ a N al comparar (`normalizeAnswer`), así que
 * escribir N también vale, pero la tecla se ofrece en español.
 */
export function keypadLetters(locale: 'en' | 'es'): string[] {
  return (locale === 'es' ? 'ABCDEFGHIJKLMNÑOPQRSTUVWXYZ' : 'ABCDEFGHIJKLMNOPQRSTUVWXYZ').split('')
}
