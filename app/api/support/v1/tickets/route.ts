// app/api/support/v1/tickets/route.ts
// GET /tickets — list tickets. Filters: status, assignee, updated_since, q. Paginated.
import { NextRequest, NextResponse } from 'next/server'
import { withNexusAuth, nexusError } from '@/lib/nexus-auth'
import { adminFetchAll } from '@/lib/supabase/admin'
import { toNexusTicket, ticketStatusFromNexus, nexusPaginate } from '@/lib/nexus-mappers'

export const GET = withNexusAuth(async (request: NextRequest) => {
  const params = request.nextUrl.searchParams
  const status = params.get('status')
  const assignee = params.get('assignee')
  const updatedSince = params.get('updated_since')
  const q = params.get('q')
  const limit = Math.min(Number(params.get('limit')) || 50, 100)
  const cursor = params.get('cursor')

  const filters: string[] = ['select=*']
  if (status) {
    const internalStatus = ticketStatusFromNexus(status)
    if (!internalStatus) return nexusError(400, 'bad_request', `Unknown status: ${status}`)
    filters.push(`status=eq.${internalStatus}`)
  }
  if (assignee) filters.push(`assignee=eq.${encodeURIComponent(assignee)}`)
  if (updatedSince) filters.push(`updated_at=gte.${encodeURIComponent(updatedSince)}`)
  if (q) filters.push(`or=(subject.ilike.*${encodeURIComponent(q)}*,email.ilike.*${encodeURIComponent(q)}*)`)
  filters.push('order=updated_at.desc')

  const { data: tickets, error } = await adminFetchAll('support_tickets', filters.join('&'))
  if (error) return nexusError(500, 'server_error', error.message)

  // Attach last_message_preview per ticket (one extra query, batched).
  const ids = (tickets ?? []).map((t: any) => t.id)
  let previews: Record<string, string> = {}
  if (ids.length > 0) {
    const { data: messages } = await adminFetchAll(
      'ticket_messages',
      `ticket_id=in.(${ids.join(',')})&select=ticket_id,body,created_at&order=created_at.desc`
    )
    for (const m of messages ?? []) {
      if (!previews[m.ticket_id]) previews[m.ticket_id] = m.body
    }
  }

  const mapped = (tickets ?? []).map((t: any) =>
    toNexusTicket({ ...t, last_message_preview: previews[t.id] ?? '' })
  )

  const { items, next_cursor } = nexusPaginate(mapped, limit, cursor)

  return NextResponse.json({ items, ...(next_cursor ? { next_cursor } : {}) })
})