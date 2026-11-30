// app/api/support/v1/tickets/[id]/route.ts
// GET  — one ticket with its full message thread
// PATCH — change status, priority or assignee
import { NextRequest, NextResponse } from 'next/server'
import { withNexusAuth, nexusError } from '@/lib/nexus-auth'
import { adminFetch, adminFetchAll } from '@/lib/supabase/admin'
import { toNexusTicket, toNexusMessage, ticketStatusFromNexus } from '@/lib/nexus-mappers'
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

export const PATCH = withNexusAuth<RouteContext>(async (request, _auth, context) => {
  const { id } = await context.params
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

  return getTicket(id)
})
