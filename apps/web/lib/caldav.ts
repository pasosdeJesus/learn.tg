// CalDAV client for Radicale — uses fetch() directly, no dependencies.
// See https://github.com/pasosdeJesus/learn.tg/issues/188 for implementation details and OpenBSD/adJ notes.

const CALDAV_URL = process.env.CALDAV_URL || ''
const CALDAV_USER = process.env.CALDAV_USER || ''
const CALDAV_PASS = process.env.CALDAV_PASS || ''

function authHeader(): string {
  return 'Basic ' + Buffer.from(`${CALDAV_USER}:${CALDAV_PASS}`).toString('base64')
}

function configured(): boolean {
  return !!(CALDAV_URL && CALDAV_USER && CALDAV_PASS)
}

export interface CalDavEvent {
  uid: string
  start: Date
  end: Date
  summary?: string
}

interface ICalEvent {
  uid: string
  dtstart: string
  dtend: string
  summary?: string
}

function formatCalDate(date: Date): string {
  return date.toISOString().replace(/[-:.]/g, '').slice(0, 15) + 'Z'
}

function parseCalDate(s: string): Date {
  const year = parseInt(s.slice(0, 4), 10)
  const month = parseInt(s.slice(4, 6), 10) - 1
  const day = parseInt(s.slice(6, 8), 10)
  const hour = parseInt(s.slice(9, 11), 10)
  const min = parseInt(s.slice(11, 13), 10)
  const sec = parseInt(s.slice(13, 15), 10)
  return new Date(Date.UTC(year, month, day, hour, min, sec))
}

function parseICalendar(ics: string): ICalEvent | null {
  const getProp = (name: string) => {
    const m = ics.match(new RegExp(`^${name}:(.+)$`, 'm'))
    return m ? m[1].trim() : undefined
  }
  const uid = getProp('UID')
  const dtstart = getProp('DTSTART')
  const dtend = getProp('DTEND')
  if (!uid || !dtstart || !dtend) return null
  return { uid, dtstart, dtend, summary: getProp('SUMMARY') }
}

interface CalDavResponseBlock {
  href: string
  ics?: string
}

function xmlUnescape(s: string): string {
  return s
    .replace(/&#13;/g, '\r')
    .replace(/&#10;/g, '\n')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&')
}

function xmlEscape(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

function parseResponseBlocks(xml: string): CalDavResponseBlock[] {
  const blocks: CalDavResponseBlock[] = []
  const blockRe = /<(?:[A-Za-z0-9]+:)?response\b[^>]*>([\s\S]*?)<\/(?:[A-Za-z0-9]+:)?response>/gi
  const hrefRe = /<(?:[A-Za-z0-9]+:)?href\b[^>]*>([\s\S]*?)<\/(?:[A-Za-z0-9]+:)?href>/i
  const dataRe = /<(?:[A-Za-z0-9]+:)?calendar-data\b[^>]*>([\s\S]*?)<\/(?:[A-Za-z0-9]+:)?calendar-data>/i
  let m: RegExpExecArray | null
  while ((m = blockRe.exec(xml)) !== null) {
    const inner = m[1]
    const hrefMatch = inner.match(hrefRe)
    if (!hrefMatch) continue
    const dataMatch = inner.match(dataRe)
    blocks.push({
      href: xmlUnescape(hrefMatch[1]).trim(),
      ics: dataMatch ? xmlUnescape(dataMatch[1]) : undefined,
    })
  }
  return blocks
}

function extractHrefs(xml: string): string[] {
  const hrefs: string[] = []
  const hrefRe = /<(?:[A-Za-z0-9]+:)?href\b[^>]*>([\s\S]*?)<\/(?:[A-Za-z0-9]+:)?href>/gi
  let m: RegExpExecArray | null
  while ((m = hrefRe.exec(xml)) !== null) {
    const href = xmlUnescape(m[1]).trim()
    if (href) hrefs.push(href)
  }
  return hrefs
}

function eventFromBlock(block: CalDavResponseBlock): CalDavEvent | null {
  if (!block.ics) return null
  const parsed = parseICalendar(block.ics)
  if (!parsed) return null
  // R-#280: el id del evento es el nombre del recurso (`{uid}.ics`), que es
  // lo que `deleteEvent` borra; no el `UID:` interno del .ics, que puede no
  // coincidir con el nombre (p. ej. bloqueos creados por el panel). Asi el
  // borrado siempre apunta al recurso que existe.
  const uid = block.href.split('/').pop()?.replace('.ics', '') || parsed.uid
  return {
    uid,
    start: parseCalDate(parsed.dtstart),
    end: parseCalDate(parsed.dtend),
    summary: parsed.summary,
  }
}

function multigetBody(hrefs: string[]): string {
  return `<?xml version="1.0" encoding="utf-8"?>
<C:calendar-multiget xmlns:D="DAV:" xmlns:C="urn:ietf:params:xml:ns:caldav">
  <D:prop><C:calendar-data/></D:prop>
${hrefs.map(h => `  <D:href>${xmlEscape(h)}</D:href>`).join('\n')}
</C:calendar-multiget>`
}

/**
 * List all events in the calendar.
 * Extracts UIDs from <href> elements in REPORT response (Radicale
 * doesn't return inline calendar-data in calendar-query). It then uses
 * `calendar-multiget` to fetch the .ics of many events in one REPORT, with
 * the per-event GET only as a fallback (a server with ~300 ms per request
 * made the old N+1 loop take seconds).
 */
export async function listEvents(): Promise<CalDavEvent[]> {
  if (!configured()) return []

  const body = `<?xml version="1.0" encoding="utf-8"?>
<C:calendar-query xmlns:C="urn:ietf:params:xml:ns:caldav">
  <C:prop><C:calendar-data/></C:prop>
</C:calendar-query>`

  const res = await fetch(CALDAV_URL, {
    method: 'REPORT',
    headers: {
      'Authorization': authHeader(),
      'Depth': '1',
      'Content-Type': 'application/xml',
    },
    body,
  })

  if (res.status !== 207) return []
  const text = await res.text()

  const blocks = parseResponseBlocks(text)
  const hrefs = Array.from(new Set(blocks.length ? blocks.map(b => b.href) : extractHrefs(text)))
  if (!hrefs.length) return []

  const events: CalDavEvent[] = []
  const resolved = new Set<string>()
  for (const block of blocks) {
    if (!block.ics) continue
    resolved.add(block.href)
    const ev = eventFromBlock(block)
    if (ev) events.push(ev)
  }

  // Pide en lotes (una sola peticion para muchos .ics). Si el servidor no
  // soporta calendar-multiget, los pendientes caen al GET individual.
  const MULTIGET_CHUNK = 100
  const pending = hrefs.filter(href => !resolved.has(href))
  for (let i = 0; i < pending.length; i += MULTIGET_CHUNK) {
    const chunk = pending.slice(i, i + MULTIGET_CHUNK)
    try {
      const mgRes = await fetch(CALDAV_URL, {
        method: 'REPORT',
        headers: {
          'Authorization': authHeader(),
          'Depth': '1',
          'Content-Type': 'application/xml',
        },
        body: multigetBody(chunk),
      })
      if (mgRes.status === 207) {
        const mgBlocks = parseResponseBlocks(await mgRes.text())
        for (const block of mgBlocks) {
          if (!chunk.includes(block.href)) continue
          resolved.add(block.href)
          const ev = eventFromBlock(block)
          if (ev) events.push(ev)
        }
      }
    } catch { /* fallback GET below */ }
  }

  // Respaldo: GET por evento para lo que no resolvio calendar-multiget.
  const unresolved = pending.filter(href => !resolved.has(href))
  const CONCURRENCY = 8
  for (let i = 0; i < unresolved.length; i += CONCURRENCY) {
    const batch = unresolved.slice(i, i + CONCURRENCY)
    const fetched = await Promise.all(
      batch.map(async (href) => {
        try {
          const icsRes = await fetch(new URL(href, CALDAV_URL).href, {
            headers: { 'Authorization': authHeader() },
          })
          if (!icsRes.ok) return null
          return { href, ics: await icsRes.text() }
        } catch {
          return null
        }
      }),
    )
    for (const item of fetched) {
      if (!item) continue
      const ev = eventFromBlock({ href: item.href, ics: item.ics })
      if (ev) events.push(ev)
    }
  }

  return events
}

/**
 * Create a new calendar event.
 * Returns the UID on success, null on failure.
 */
export async function createEvent(
  summary: string,
  start: Date,
  end: Date,
  description?: string,
  rrule?: string
): Promise<string | null> {
  if (!configured()) return null

  const uid = crypto.randomUUID()
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//learn.tg//Verification//EN',
    'BEGIN:VEVENT',
    `UID:${uid}`,
    `DTSTART:${formatCalDate(start)}`,
    `DTEND:${formatCalDate(end)}`,
    `SUMMARY:${summary}`,
  ]
  if (description) lines.push(`DESCRIPTION:${description}`)
  if (rrule) lines.push(`RRULE:${rrule}`)
  lines.push('END:VEVENT', 'END:VCALENDAR')

  const res = await fetch(`${CALDAV_URL}${uid}.ics`, {
    method: 'PUT',
    headers: {
      'Authorization': authHeader(),
      'Content-Type': 'text/calendar',
    },
    body: lines.join('\r\n'),
  })

  return res.status === 201 || res.status === 204 ? uid : null
}

/**
 * Delete a calendar event by UID.
 */
export async function deleteEvent(uid: string): Promise<boolean> {
  if (!configured()) return false

  const res = await fetch(`${CALDAV_URL}${uid}.ics`, {
    method: 'DELETE',
    headers: { 'Authorization': authHeader() },
  })

  // 404/410: el recurso ya no está (otro verificador lo borró, o es un segundo
  // intento tras un borrado que sí se aplicó). Borrar es idempotente; tratarlo
  // como error mostraba "Failed to delete event" sobre algo ya borrado (R-#280).
  return res.status === 200 || res.status === 204 || res.status === 404 || res.status === 410
}
