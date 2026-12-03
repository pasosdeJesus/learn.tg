// Traducción mínima para el motor: la UI recibe el idioma y trae sus diccionarios;
// no depende del sistema de i18n de ninguna app.

export type Dictionary = Record<string, string>

export function createT(lang: string, dictionaries: Partial<Record<'en' | 'es', Dictionary>>) {
  const dict = dictionaries[lang as 'en' | 'es'] ?? dictionaries.en ?? {}
  return (key: string, ...args: string[]): string => {
    let value = dict[key] ?? key
    args.forEach((arg, index) => {
      value = value.replace(`{{${index}}}`, arg)
    })
    return value
  }
}
