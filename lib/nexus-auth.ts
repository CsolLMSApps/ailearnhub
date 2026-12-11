// lib/nexus-auth.ts
//
// Auth + audit for the Application Nexus Support API (see
// "Application Nexus: Integration Spec for App Teams", §2, §6 and §7).
//
// Key design:
//  - The Nexus sends  Authorization: Bearer <key>  and  X-Nexus-Agent: <support person id>
//  - We never store the plaintext key — only sha256(key) in nexus_api_keys.key_hash.
//  - Every call is logged to nexus_audit_log with the agent id, so actions can
//    be traced to a person (spec §7).
//  - Scopes (spec v4 §2): 'support' (tickets/messages/users), 'billing:read',
//    'activity:read'. A route declares which scope it needs via the second
//    argument to withNexusAuth — omitted, it defaults to 'support', so every
//    endpoint built before this change keeps working exactly as before.
//    Pass scope: null for an endpoint any valid key may call regardless of
//    its scopes (health, manifest — pure metadata, no user data).
//  - Rate limiting (spec §6): "allow at least 60 requests per minute for the
//    Nexus key. Return 429 with a Retry-After header if exceeded." Counted
//    per api_key_id in a 1-minute Postgres window (see
//    supabase/migrations/nexus_rate_limit.sql) so the count is correct even
//    across multiple serverless instances — an in-memory counter per
//    function instance would under-count under real traffic.

import { createHash, randomBytes, timingSafeEqual } from 'crypto'
import { NextRequest, NextResponse } from 'next/server'
import { adminFetch, adminFetchAll } from '@/lib/supabase/admin'

const KEY_BYTES = 32 // 256 bits of entropy
const RATE_LIMIT_PER_MINUTE = 60

export type NexusEnvironment = 'staging' | 'production'
export type NexusScope = 'support' | 'billing:read' | 'activity:read'

/** Generates a new plaintext key + its hash. Call once per key; show the
 *  plaintext to the operator exactly once, then discard it — only the hash
 *  is ever persisted. */
export function generateNexusApiKey(environment: NexusEnvironment) {
  const envTag = environment === 'production' ? 'live' : 'test'
  const secret = randomBytes(KEY_BYTES).toString('base64url')
  const plaintext = `nexus_${envTag}_${secret}`
  const keyHash = hashNexusApiKey(plaintext)
  const keyPrefix = plaintext.slice(0, 16) // safe to log/display, not reversible to the secret
  return { plaintext, keyHash, keyPrefix }
}

export function hashNexusApiKey(plaintext: string): string {
  return createHash('sha256').update(plaintext).digest('hex')
}

function safeEqualHex(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'hex')
  const bufB = Buffer.from(b, 'hex')
  if (bufA.length !== bufB.length) return false
  return timingSafeEqual(bufA, bufB)
}

export interface NexusAuthResult {
  ok: boolean
  status: number
  error?: { code: string; message: string }
  apiKeyId?: string
  environment?: NexusEnvironment
  agentId?: string
  scopes?: string[]
  retryAfterSeconds?: number // set only when status === 429
}

/**
 * Validates the Authorization header + X-Nexus-Agent header against
 * nexus_api_keys, and (unless requiredScope is null) checks the key carries
 * the given scope. Does NOT write the audit row itself — call
 * logNexusRequest() after the response is known, from the route handler,
 * so the real status code is recorded.
 */
export async function verifyNexusAuth(
  request: NextRequest,
  requiredScope: NexusScope | null = 'support'
): Promise<NexusAuthResult> {
  const authHeader = request.headers.get('authorization') || ''
  const match = authHeader.match(/^Bearer\s+(.+)$/i)
  if (!match) {
    return { ok: false, status: 401, error: { code: 'unauthorized', message: 'Missing Authorization: Bearer <key> header' } }
  }
  const plaintext = match[1].trim()

  const agentId = request.headers.get('x-nexus-agent')
  if (!agentId) {
    return { ok: false, status: 400, error: { code: 'bad_request', message: 'Missing X-Nexus-Agent header' } }
  }

  const keyHash = hashNexusApiKey(plaintext)

  // Look up by hash. We still compare with timingSafeEqual below in case a
  // future lookup strategy ever returns more than an exact match.
  const { data: row, error } = await adminFetch(
    'nexus_api_keys',
    `key_hash=eq.${keyHash}&select=id,key_hash,environment,scopes,revoked_at&limit=1`
  )

  if (error || !row || !safeEqualHex(row.key_hash, keyHash)) {
    return { ok: false, status: 401, error: { code: 'bad_key', message: 'Invalid API key' } }
  }

  if (row.revoked_at) {
    return { ok: false, status: 401, error: { code: 'bad_key', message: 'This API key has been revoked' } }
  }

  const scopes: string[] = row.scopes ?? []

  if (requiredScope !== null && !scopes.includes(requiredScope)) {
    return {
      ok: false,
      status: 403,
      error: { code: 'forbidden', message: `Key is not scoped for '${requiredScope}' access` },
    }
  }

  // ── Rate limit (spec §6): 60 requests/minute per key ──────────────────
  const rateLimitResult = await checkRateLimit(row.id)
  if (!rateLimitResult.ok) {
    return {
      ok: false,
      status: 429,
      error: { code: 'rate_limited', message: 'Too many requests. Please slow down.' },
      retryAfterSeconds: rateLimitResult.retryAfterSeconds,
    }
  }

  return { ok: true, status: 200, apiKeyId: row.id, environment: row.environment, agentId, scopes }
}

/** Atomically bumps this key's counter for the current 1-minute window via
 *  the nexus_rate_limit_increment() Postgres function, and reports whether
 *  this request is still within the spec's 60/minute allowance. */
async function checkRateLimit(apiKeyId: string): Promise<{ ok: boolean; retryAfterSeconds?: number }> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL ?? ''
  const key = (process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY) ?? ''
  if (!url || !key) return { ok: true } // misconfigured env — fail open rather than blocking all traffic

  const nowMs = Date.now()
  const windowStart = new Date(Math.floor(nowMs / 60_000) * 60_000).toISOString()
  const secondsIntoWindow = Math.floor((nowMs % 60_000) / 1000)
  const retryAfterSeconds = Math.max(1, 60 - secondsIntoWindow)

  try {
    const res = await fetch(`${url}/rest/v1/rpc/nexus_rate_limit_increment`, {
      method: 'POST',
      headers: {
        apikey: key,
        Authorization: `Bearer ${key}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ p_api_key_id: apiKeyId, p_window: windowStart }),
      cache: 'no-store',
    })
    if (!res.ok) return { ok: true } // RPC not deployed yet, etc. — fail open, don't 500 every request
    const count = await res.json()
    if (typeof count === 'number' && count > RATE_LIMIT_PER_MINUTE) {
      return { ok: false, retryAfterSeconds }
    }
    return { ok: true }
  } catch {
    return { ok: true } // never let the limiter itself take the API down
  }
}

/** Fire-and-forget audit log write + best-effort last_used_at bump. */
export async function logNexusRequest(params: {
  apiKeyId?: string
  agentId?: string
  method: string
  path: string
  statusCode: number
  ip?: string | null
}) {
  const { adminInsert } = await import('@/lib/supabase/admin')
  try {
    await adminInsert('nexus_audit_log', {
      api_key_id: params.apiKeyId ?? null,
      agent_id: params.agentId ?? null,
      method: params.method,
      path: params.path,
      status_code: params.statusCode,
      ip: params.ip ?? null,
    })
    if (params.apiKeyId) {
      // best-effort — not critical if this fails
      await fetch(`${process.env.NEXT_PUBLIC_SUPABASE_URL}/rest/v1/nexus_api_keys?id=eq.${params.apiKeyId}`, {
        method: 'PATCH',
        headers: {
          apikey: process.env.SUPABASE_SERVICE_ROLE_KEY!,
          Authorization: `Bearer ${process.env.SUPABASE_SERVICE_ROLE_KEY}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ last_used_at: new Date().toISOString() }),
      })
    }
  } catch {
    // Audit logging must never break the actual request.
  }
}

/** Standard error body shape required by spec §6. */
export function nexusError(status: number, code: string, message: string) {
  return NextResponse.json({ error: { code, message } }, { status })
}

/**
 * Wraps a Support API route handler with auth + audit logging in one call.
 *
 * Usage (unchanged from before — defaults to requiring the 'support' scope):
 *   export const GET = withNexusAuth(async (req, auth) => { ... })
 *
 * Usage for a billing/activity-only endpoint:
 *   export const GET = withNexusAuth(async (req, auth) => { ... }, { scope: 'billing:read' })
 *
 * Usage for a scope-free endpoint (health, manifest):
 *   export const GET = withNexusAuth(async (req, auth) => { ... }, { scope: null })
 */
export function withNexusAuth<Ctx = unknown>(
  handler: (request: NextRequest, auth: NexusAuthResult, context: Ctx) => Promise<NextResponse>,
  options: { scope?: NexusScope | null } = {}
) {
  const requiredScope = options.scope === undefined ? 'support' : options.scope

  return async (request: NextRequest, context: Ctx) => {
    const auth = await verifyNexusAuth(request, requiredScope)
    let response: NextResponse

    if (!auth.ok) {
      response = NextResponse.json({ error: auth.error }, { status: auth.status })
      if (auth.status === 429 && auth.retryAfterSeconds) {
        response.headers.set('Retry-After', String(auth.retryAfterSeconds))
      }
    } else {
      response = await handler(request, auth, context)
    }

    await logNexusRequest({
      apiKeyId: auth.apiKeyId,
      agentId: auth.agentId,
      method: request.method,
      path: request.nextUrl.pathname,
      statusCode: response.status,
      ip: request.headers.get('x-forwarded-for'),
    })

    return response
  }
}