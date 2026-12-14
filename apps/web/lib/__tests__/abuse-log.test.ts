import { describe, it, expect } from 'vitest'
import {
  clientIp,
  isValidServerActionId,
  isServerActionProbe,
  abuseLogPath,
} from '../abuse-log'

describe('abuse-log', () => {
  describe('clientIp', () => {
    it('prefiere x-real-ip', () => {
      const headers = new Headers({
        'x-real-ip': '203.0.113.7',
        'x-forwarded-for': '198.51.100.1, 10.0.0.2',
      })
      expect(clientIp(headers)).toBe('203.0.113.7')
    })

    it('usa la primera entrada de x-forwarded-for', () => {
      const headers = new Headers({ 'x-forwarded-for': '198.51.100.1, 10.0.0.2' })
      expect(clientIp(headers)).toBe('198.51.100.1')
    })

    it('cae a cf-connecting-ip', () => {
      const headers = new Headers({ 'cf-connecting-ip': '192.0.2.9' })
      expect(clientIp(headers)).toBe('192.0.2.9')
    })

    it('devuelve vacío sin cabeceras de proxy', () => {
      expect(clientIp(new Headers())).toBe('')
    })
  })

  describe('isValidServerActionId', () => {
    it('acepta sha1 (40 hex) y sha256 (64 hex)', () => {
      expect(isValidServerActionId('a'.repeat(40))).toBe(true)
      expect(isValidServerActionId('0123456789abcdef'.repeat(4))).toBe(true)
    })

    it('rechaza el sondeo "x" y valores vacíos', () => {
      expect(isValidServerActionId('x')).toBe(false)
      expect(isValidServerActionId('')).toBe(false)
      expect(isValidServerActionId(null)).toBe(false)
      expect(isValidServerActionId('test')).toBe(false)
    })
  })

  describe('isServerActionProbe', () => {
    it('detecta Next-Action inválido', () => {
      const headers = new Headers({ 'next-action': 'x' })
      expect(isServerActionProbe(headers)).toBe(true)
    })

    it('no marca una acción legítima', () => {
      const headers = new Headers({ 'next-action': 'f'.repeat(40) })
      expect(isServerActionProbe(headers)).toBe(false)
    })

    it('no marca peticiones sin Next-Action', () => {
      expect(isServerActionProbe(new Headers({ accept: 'text/html' }))).toBe(false)
    })
  })

  describe('abuseLogPath', () => {
    it('usa /tmp por defecto y respeta ABUSE_LOG', () => {
      const previous = process.env.ABUSE_LOG
      delete process.env.ABUSE_LOG
      expect(abuseLogPath()).toBe('/tmp/learn-tg-abuse.log')
      process.env.ABUSE_LOG = '/var/log/otro.log'
      expect(abuseLogPath()).toBe('/var/log/otro.log')
      if (previous === undefined) delete process.env.ABUSE_LOG
      else process.env.ABUSE_LOG = previous
    })
  })
})
