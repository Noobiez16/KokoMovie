import { beforeEach, describe, expect, it, vi } from 'vitest'

const dnsMock = vi.hoisted(() => ({
  lookup: vi.fn(),
  resolve4: vi.fn(),
  resolve6: vi.fn(),
  setServers: vi.fn(),
}))

vi.mock('dns', () => ({
  lookup: dnsMock.lookup,
  Resolver: class {
    setServers = dnsMock.setServers
    resolve4 = dnsMock.resolve4
    resolve6 = dnsMock.resolve6
  },
}))

import { createAuthenticatedHttpAgents } from '../../main/providers/http-agents'
import { resilientLookup } from '../../main/providers/resilient-dns'

describe('authenticated outbound agents', () => {
  beforeEach(() => {
    dnsMock.lookup.mockReset()
    dnsMock.resolve4.mockReset()
    dnsMock.resolve6.mockReset()
    dnsMock.setServers.mockReset()
  })

  it('keeps connections alive with resilientLookup and certificate verification enabled', () => {
    const { httpAgent, httpsAgent } = createAuthenticatedHttpAgents(12)
    const httpOptions = (httpAgent as unknown as {
      options: { keepAlive?: boolean; lookup?: unknown }
    }).options
    const httpsOptions = (httpsAgent as unknown as {
      options: { keepAlive?: boolean; maxSockets?: number; rejectUnauthorized?: boolean; lookup?: unknown }
    }).options

    expect(httpOptions.keepAlive).toBe(true)
    expect(httpOptions.lookup).toBe(resilientLookup)
    expect(httpsOptions.keepAlive).toBe(true)
    expect(httpsOptions.maxSockets).toBe(12)
    expect(httpsOptions.rejectUnauthorized).toBe(true)
    expect(httpsOptions.lookup).toBe(resilientLookup)

    httpAgent.destroy()
    httpsAgent.destroy()
  })

  it('falls back to public DNS when the system resolver returns ENOTFOUND', async () => {
    const notFound = Object.assign(new Error('ENOTFOUND'), { code: 'ENOTFOUND' })
    dnsMock.lookup.mockImplementation((_host: string, _opts: unknown, cb: Function) => cb(notFound))
    dnsMock.resolve4.mockImplementation((_host: string, cb: Function) => cb(null, ['217.147.172.19']))

    const result = await new Promise<{ err: NodeJS.ErrnoException | null; address: unknown; family?: number }>((resolve) => {
      resilientLookup('sc-u16-01.vix-content.net', { all: true }, (err, address, family) => {
        resolve({ err, address, family })
      })
    })

    expect(result.err).toBeNull()
    expect(result.address).toEqual([{ address: '217.147.172.19', family: 4 }])
    expect(dnsMock.resolve4).toHaveBeenCalledWith('sc-u16-01.vix-content.net', expect.any(Function))
  })

  it('rejects private system DNS results without falling back to public DNS', async () => {
    dnsMock.lookup.mockImplementation((_host: string, _opts: unknown, cb: Function) => {
      cb(null, [{ address: '127.0.0.1', family: 4 }])
    })

    const err = await new Promise<NodeJS.ErrnoException | null>((resolve) => {
      resilientLookup('rebind.example', { all: true }, (error) => resolve(error))
    })

    expect(err?.code).toBe('EACCES')
    expect(dnsMock.resolve4).not.toHaveBeenCalled()
    expect(dnsMock.resolve6).not.toHaveBeenCalled()
  })

  it('rejects private addresses returned by public DNS fallback', async () => {
    const notFound = Object.assign(new Error('ENOTFOUND'), { code: 'ENOTFOUND' })
    dnsMock.lookup.mockImplementation((_host: string, _opts: unknown, cb: Function) => cb(notFound))
    dnsMock.resolve4.mockImplementation((_host: string, cb: Function) => cb(null, ['10.0.0.5']))

    const err = await new Promise<NodeJS.ErrnoException | null>((resolve) => {
      resilientLookup('blocked-private.example', {}, (error) => resolve(error))
    })

    expect(err?.code).toBe('EACCES')
  })

  it('preserves the original DNS error when public DNS returns empty answers', async () => {
    const notFound = Object.assign(new Error('ENOTFOUND'), { code: 'ENOTFOUND' })
    dnsMock.lookup.mockImplementation((_host: string, _opts: unknown, cb: Function) => cb(notFound))
    dnsMock.resolve4.mockImplementation((_host: string, cb: Function) => cb(null, []))
    dnsMock.resolve6.mockImplementation((_host: string, cb: Function) => cb(null, []))

    const err = await new Promise<NodeJS.ErrnoException | null>((resolve) => {
      resilientLookup('missing.example', {}, (error) => resolve(error))
    })

    expect(err).toBe(notFound)
    expect(err?.code).toBe('ENOTFOUND')
  })
})
