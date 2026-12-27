import { lookup, Resolver, type LookupAddress } from 'dns'
import { isIP } from 'net'
import { validateResolvedAddresses } from './network-policy.js'

// Some ISPs return NXDOMAIN for streaming CDN hosts (such as VixSrc's `*.vix-content.net`)
// even though those domains resolve normally on public resolvers. All outbound provider,
// download, and extractor sockets share this lookup so system DNS runs first (respecting
// /etc/hosts and VPNs), public DNS acts strictly as a fallback on non-policy failures, and
// private/reserved addresses are always rejected with EACCES on every path. See DN-047.
const PUBLIC_DNS_SERVERS = ['1.1.1.1', '8.8.8.8', '9.9.9.9']
const DEFAULT_PUBLIC_DNS_TIMEOUT_MS = 2_000
const DEFAULT_RESOLVE_TIMEOUT_MS = 3_000

const publicDnsResolver = new Resolver({
  timeout: DEFAULT_PUBLIC_DNS_TIMEOUT_MS,
  tries: 1,
})
publicDnsResolver.setServers(PUBLIC_DNS_SERVERS)

function unsafeDnsError(cause?: unknown): NodeJS.ErrnoException {
  const error = new Error('DNS resolved to a private or reserved address', cause ? { cause } : undefined) as NodeJS.ErrnoException
  error.code = 'EACCES'
  return error
}

function isPolicyBlockedAddress(addresses: readonly string[]): boolean {
  try {
    validateResolvedAddresses(addresses)
    return false
  } catch {
    return true
  }
}

export interface ResilientLookupOptions {
  all?: boolean
  family?: number
  hints?: number
  verbatim?: boolean
}

type LookupCallback = (
  err: NodeJS.ErrnoException | null,
  address?: string | LookupAddress[],
  family?: number,
) => void

export function resilientLookup(
  hostname: string,
  options: unknown,
  callback: LookupCallback,
): void {
  const cb = (typeof options === 'function' ? options : callback) as LookupCallback
  const opts = (typeof options === 'object' && options !== null ? options : {}) as ResilientLookupOptions
  const normalized = hostname.replace(/^\[|\]$/g, '')
  const requestedFamily = opts.family === 4 || opts.family === 6 ? opts.family : 0

  const finish = (entries: LookupAddress[]) => {
    try {
      validateResolvedAddresses(entries.map((entry) => entry.address))
    } catch (cause) {
      cb(unsafeDnsError(cause))
      return
    }
    if (opts.all) cb(null, entries)
    else cb(null, entries[0]!.address, entries[0]!.family)
  }

  const literalFamily = isIP(normalized)
  if (literalFamily) {
    finish([{ address: normalized, family: literalFamily }])
    return
  }

  const sysLookup = lookup as unknown as (
    host: string,
    lookupOpts: object,
    done: (err: NodeJS.ErrnoException | null, address: string | LookupAddress[], family: number) => void,
  ) => void

  sysLookup(hostname, { ...opts, all: true }, (sysErr, address, family) => {
    if (!sysErr) {
      const resolved: LookupAddress[] = Array.isArray(address)
        ? address
        : [{ address, family }]
      // Never fall back to public DNS when the system resolver returned an address set
      // containing private/reserved IPs — that would bypass SSRF/local-network guards.
      finish(resolved)
      return
    }

    let sawUnsafeAddress = false

    const tryIpv6 = () => {
      if (requestedFamily === 4) {
        cb(sawUnsafeAddress ? unsafeDnsError() : sysErr)
        return
      }
      publicDnsResolver.resolve6(hostname, (e6, addrs6) => {
        if (!e6 && (addrs6?.length ?? 0) > 0) {
          if (isPolicyBlockedAddress(addrs6)) {
            cb(unsafeDnsError())
            return
          }
          finish(addrs6.map((ip) => ({ address: ip, family: 6 })))
          return
        }
        cb(sawUnsafeAddress ? unsafeDnsError() : sysErr)
      })
    }

    if (requestedFamily === 6) {
      tryIpv6()
      return
    }

    publicDnsResolver.resolve4(hostname, (e4, addrs4) => {
      if (!e4 && (addrs4?.length ?? 0) > 0) {
        if (isPolicyBlockedAddress(addrs4)) {
          sawUnsafeAddress = true
          cb(unsafeDnsError())
          return
        }
        finish(addrs4.map((ip) => ({ address: ip, family: 4 })))
        return
      }
      tryIpv6()
    })
  })
}

export async function resolvePublicAddresses(
  hostname: string,
  timeoutMs = DEFAULT_RESOLVE_TIMEOUT_MS,
): Promise<LookupAddress[]> {
  const normalized = hostname.replace(/^\[|\]$/g, '')
  const literalFamily = isIP(normalized)
  if (literalFamily) {
    validateResolvedAddresses([normalized])
    return [{ address: normalized, family: literalFamily }]
  }

  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      new Promise<LookupAddress[]>((resolve, reject) => {
        resilientLookup(normalized, { all: true, verbatim: true }, (err, address) => {
          if (err) {
            reject(err)
            return
          }
          if (Array.isArray(address) && address.length > 0) {
            resolve(address)
            return
          }
          reject(new Error('DNS lookup returned no addresses'))
        })
      }),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('Provider DNS lookup timed out')), timeoutMs)
      }),
    ])
  } finally {
    if (timer) clearTimeout(timer)
  }
}
