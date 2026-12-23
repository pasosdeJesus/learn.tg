export interface CountryOption {
  id: number
  nombre?: string
  nombreiso_ingles?: string
}

export interface ReligionOption {
  id: number
  nombre?: string
  name_english?: string
}

/** Display label for a country, localized and without ISO "(the)" suffixes. */
export function countryDisplayName(country: CountryOption, lang: string): string {
  const raw = lang === 'en' && country.nombreiso_ingles
    ? country.nombreiso_ingles
    : (country.nombre || `#${country.id}`)
  return raw.replace(/\s*\(the\)\s*$/i, '').trim()
}

export function religionDisplayName(religion: ReligionOption, lang: string): string {
  return lang === 'en' && religion.name_english
    ? religion.name_english
    : (religion.nombre || `#${religion.id}`)
}

export function sortByDisplayName<T>(items: T[], label: (item: T) => string, lang: string): T[] {
  const locale = String(lang).toLowerCase().startsWith('es') ? 'es' : 'en'
  return items.slice().sort((a, b) =>
    label(a).localeCompare(label(b), locale, { sensitivity: 'base' }))
}
