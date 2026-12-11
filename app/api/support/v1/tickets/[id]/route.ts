// app/api/support/v1/tickets/[id]/route.ts
// GET  — one ticket with its full message thread
// PATCH — change status, priority or assignee
import { NextRequest, NextResponse } from 'next/server'
import { withNexusAuth, nexusError } from '@/lib/nexus-auth'
import { adminFetch, adminFetchAll, adminFetchUsers } from '@/lib/supabase/admin'
import { toNexusTicket, toNexusMessage, ticketStatusFromNexus } from '@/lib/nexus-mappers'
import { dispatchNexusWebhook } from '@/lib/nexus-webhooks'
import { createClient } from '@supabase/supabase-js'

const supabaseAdmin = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!
)

type RouteContext = { params: Promise<{ id: string }> }

export const GET = withNexusAuth<RouteContext>(async (_request, _auth, context) => {
  const { id } = await context.params
  return getTicket(id)
})

async function getTicket(id: string) {
  const { data: ticket, error } = await adminFetch('support_tickets', `id=eq.${id}&select=*&limit=1`)
  if (error) return nexusError(500, 'server_error', error.message)
  if (!ticket) return nexusError(404, 'not_found', 'Ticket not found')

  // ── Self-healing user_id (fixes tickets created before accounts were
  // linked at submit time, or submitted while the person wasn't logged in
  // even though they do have an account) ─────────────────────────────────
  // If this ticket has no user_id yet, try to resolve one by matching its
  // email against real Supabase Auth accounts. If found, persist it so
  // future reads (and the admin panel) don't need to redo this lookup.
  if (!ticket.user_id && ticket.email) {
    const { data: users } = await adminFetchUsers()
    const match = (users ?? []).find(
      (u: any) => (u.email ?? '').toLowerCase() === ticket.email.toLowerCase()
    )
    if (match) {
      ticket.user_id = match.id
      // Supabase's query builder returns a PromiseLike (not a full Promise),
      // which has no .catch() of its own — Promise.resolve(...) wraps it so
      // this fire-and-forget write can't throw an unhandled rejection.
      Promise.resolve(
        supabaseAdmin.from('support_tickets').update({ user_id: match.id }).eq('id', ticket.id)
      ).catch(() => {}) // best-effort backfill — never block the response on it
    }
  }

  const { data: messages } = await adminFetchAll(
    'ticket_messages',
    `ticket_id=eq.${id}&select=*&order=created_at.asc`
  )

  const sorted = [...(messages ?? [])].sort(
    (a: any, b: any) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
  )
  const lastMessagePreview = sorted[0]?.body ?? ''

  return NextResponse.json({
    ticket: toNexusTicket({ ...ticket, last_message_preview: lastMessagePreview }),
    messages: (messages ?? []).map(toNexusMessage),
  })
}

export const PATCH = withNexusAuth<RouteContext>(async (request, auth, context) => {
  const { id } = await context.params
  const idempotencyKey = request.headers.get('idempotency-key')
  const path = request.nextUrl.pathname

  // ── Idempotent replay (spec §6) ─────────────────────────────────────────
  if (idempotencyKey && auth.apiKeyId) {
    const { data: existing } = await adminFetch(
      'nexus_idempotency_keys',
      `api_key_id=eq.${auth.apiKeyId}&idempotency_key=eq.${encodeURIComponent(idempotencyKey)}&path=eq.${encodeURIComponent(path)}&select=status_code,response_body&limit=1`
    )
    if (existing) {
      return NextResponse.json(existing.response_body, { status: existing.status_code })
    }
  }

  const body = await request.json().catch(() => ({}))

  const update: Record<string, any> = { updated_at: new Date().toISOString() }

  if (body.status !== undefined) {
    const internalStatus = ticketStatusFromNexus(body.status)
    if (!internalStatus) return nexusError(400, 'bad_request', `Unknown status: ${body.status}`)
    update.status = internalStatus
  }
  if (body.priority !== undefined) {
    if (!['low', 'normal', 'high', 'urgent'].includes(body.priority)) {
      return nexusError(400, 'bad_request', `Unknown priority: ${body.priority}`)
    }
    update.priority = body.priority
  }
  if (body.assignee !== undefined) {
    update.assignee = body.assignee
  }

  if (Object.keys(update).length === 1) {
    return nexusError(400, 'bad_request', 'Provide at least one of: status, priority, assignee')
  }

  const { error } = await supabaseAdmin.from('support_tickets').update(update).eq('id', id)
  if (error) return nexusError(500, 'server_error', error.message)

  // ── Notify the Nexus (spec §5: ticket.updated) ────────────────────────
  dispatchNexusWebhook({ event: 'ticket.updated', objectId: id }).catch(() => {})

  const response = await getTicket(id)

  if (idempotencyKey && auth.apiKeyId && response.status < 400) {
    const responseBody = await response.clone().json()
    const { adminInsert } = await import('@/lib/supabase/admin')
    await adminInsert('nexus_idempotency_keys', {
      api_key_id: auth.apiKeyId,
      idempotency_key: idempotencyKey,
      path,
      status_code: response.status,
      response_body: responseBody,
    }).catch(() => {}) // best-effort; a duplicate race just means both succeed once each
  }

  return response
})