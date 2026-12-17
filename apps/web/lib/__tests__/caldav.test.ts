import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const ORIGINAL_ENV = {
  CALDAV_URL: process.env.CALDAV_URL,
  CALDAV_USER: process.env.CALDAV_USER,
  CALDAV_PASS: process.env.CALDAV_PASS,
}

function ics(uid: string, summary: string) {
  return [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'BEGIN:VEVENT',
    `UID:${uid}`,
    'DTSTART:20261217T140000Z',
    'DTEND:20261217T150000Z',
    `SUMMARY:${summary}`,
    'END:VEVENT',
    'END:VCALENDAR',
  ].join('\r\n')
}

function multistatus(responses: string[]) {
  return `<?xml version="1.0" encoding="utf-8"?>
<ns0:multistatus xmlns:ns0="DAV:" xmlns:C="urn:ietf:params:xml:ns:caldav">
${responses.join('\n')}
</ns0:multistatus>`
}

function responseBlock(href: string, data?: string) {
  return `<ns0:response><ns0:href>${href}</ns0:href><ns0:propstat><ns0:prop>${
    data ? `<C:calendar-data>${data}</C:calendar-data>` : ''
  }</ns0:prop></ns0:propstat></ns0:response>`
}

async function loadCalDav() {
  vi.resetModules()
  return await import('../caldav')
}

describe('lib/caldav listEvents', () => {
  beforeEach(() => {
    process.env.CALDAV_URL = 'https://cal.example/cal/u/default/'
    process.env.CALDAV_USER = 'u'
    process.env.CALDAV_PASS = 'p'
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    for (const [k, v] of Object.entries(ORIGINAL_ENV)) {
      if (v === undefined) delete process.env[k]
      else process.env[k] = v
    }
  })

  it('uses calendar-multiget to fetch all iCal data in one REPORT', async () => {
    const initial = multistatus([
      responseBlock('/cal/u/default/a.ics'),
      responseBlock('/cal/u/default/b.ics'),
    ])
    const multi = multistatus([
      responseBlock('/cal/u/default/a.ics', ics('uid-a', 'A')),
      responseBlock('/cal/u/default/b.ics', ics('uid-b', 'B')),
    ])
    const fetchMock = vi.fn(async (_url: any, init: any) => {
      const body = String(init?.body || '')
      if (body.includes('calendar-multiget')) return new Response(multi, { status: 207 })
      return new Response(initial, { status: 207 })
    })
    vi.stubGlobal('fetch', fetchMock)

    const { listEvents } = await loadCalDav()
    const events = await listEvents()

    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(String(fetchMock.mock.calls[1][1]?.body)).toContain('calendar-multiget')
    expect(events.map(e => e.uid)).toEqual(['a', 'b'])
    expect(events[0].summary).toBe('A')
    expect(events[0].start.toISOString()).toBe('2026-12-17T14:00:00.000Z')
  })

  it('falls back to per-event GET when calendar-multiget is not supported', async () => {
    const initial = multistatus([responseBlock('/cal/u/default/c.ics')])
    const fetchMock = vi.fn(async (url: any, init: any) => {
      const body = String(init?.body || '')
      if (body.includes('calendar-multiget')) return new Response('not found', { status: 404 })
      if (String(url).endsWith('/c.ics')) return new Response(ics('uid-c', 'C'), { status: 200 })
      return new Response(initial, { status: 207 })
    })
    vi.stubGlobal('fetch', fetchMock)

    const { listEvents } = await loadCalDav()
    const events = await listEvents()

    expect(fetchMock).toHaveBeenCalledTimes(3)
    expect(events).toHaveLength(1)
    expect(events[0].uid).toBe('c')
    expect(events[0].summary).toBe('C')
  })
})
