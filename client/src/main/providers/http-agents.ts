import http from 'node:http'
import https from 'node:https'
import { resilientLookup } from './resilient-dns.js'

export function createAuthenticatedHttpAgents(maxSockets: number): {
  httpAgent: http.Agent
  httpsAgent: https.Agent
} {
  // Attach resilientLookup directly to the Agent: in Node.js, an Agent-level `lookup`
  // takes precedence over per-request `opts.lookup`, so any request routed through these
  // keep-alive agents otherwise loses the public-DNS fallback for ISP-filtered CDNs.
  const common = {
    keepAlive: true,
    maxSockets,
    keepAliveMsecs: 30_000,
    lookup: resilientLookup as http.RequestOptions['lookup'],
  }

  return {
    httpAgent: new http.Agent(common),
    httpsAgent: new https.Agent({
      ...common,
      rejectUnauthorized: true,
    }),
  }
}
