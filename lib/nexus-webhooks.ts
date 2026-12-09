// lib/nexus-webhooks.ts
//
// Outbound webhooks for the Application Nexus integration (spec §5, and
// v4 §5 which makes user.deleted required for GDPR/CCPA compliance).
//
// Safe by design: until NEXUS_WEBHOOK_URL and NEXUS_WEBHOOK_SECRET are
// set in the environment, every call here is a silent no-op (logged to
// the console, never thrown), so none of the call sites that fire these
// need to guard against "webhooks aren't configured yet."
//
// Retry note: the spec asks for retries "with increasing delays over at
// least 24 hours." A serverless function can't hold a request open that
// long, so this does 3 fast in-request retries (covers transient network
// blips) and gives up after that, logging the failure. True 24h retry
// needs a durable queue + cron (e.g. a nexus_webhook_log table + Vercel
// Cron) — a reasonable follow-up once the Nexus team's endpoint exists
// and we can see real failure patterns.

import { createHmac } from 'crypto'

export type NexusWebhookEvent =
  | 'ticket.created'
  | 'ticket.updated'
  | 'message.created'
  | 'user.deleted'

interface DispatchParams {
  event: NexusWebhookEvent
  objectId: string
}

const APP_NAME = 'ailearnhub.io'
const RETRY_DELAYS_MS = [500, 1500, 4000] // increasing delay between the 3 attempts

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

/**
 * Fire-and-forget: never throws, never blocks the caller's response on
 * network latency longer than the retries above. Call it after the DB
 * write that the event describes has already succeeded.
 */
export async function dispatchNexusWebhook({ event, objectId }: DispatchParams): Promise<void> {
  const url = process.env.NEXUS_WEBHOOK_URL
  const secret = process.env.NEXUS_WEBHOOK_SECRET

  if (!url || !secret) {
    console.log(`[nexus-webhooks] ${event} (${objectId}) — not sent: NEXUS_WEBHOOK_URL/SECRET not configured yet`)
    return
  }

  const payload = {
    event,
    app: APP_NAME,
    id: objectId,
    timestamp: new Date().toISOString(),
  }
  const body = JSON.stringify(payload)
  const signature = createHmac('sha256', secret).update(body).digest('hex')

  for (let attempt = 0; attempt <= RETRY_DELAYS_MS.length; attempt++) {
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Signature': signature,
        },
        body,
      })
      if (res.ok) return // 2xx — done
      console.warn(`[nexus-webhooks] ${event} (${objectId}) — non-2xx response ${res.status} on attempt ${attempt + 1}`)
    } catch (err) {
      console.warn(`[nexus-webhooks] ${event} (${objectId}) — request failed on attempt ${attempt + 1}:`, err)
    }

    if (attempt < RETRY_DELAYS_MS.length) {
      await sleep(RETRY_DELAYS_MS[attempt])
    }
  }

  console.error(`[nexus-webhooks] ${event} (${objectId}) — gave up after ${RETRY_DELAYS_MS.length + 1} attempts`)
}