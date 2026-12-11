// app/api/support/v1/tickets/route.ts
// GET /tickets — list tickets. Filters: status, assignee, updated_since, q. Paginated.
import { NextRequest, NextResponse } from 'next/server'
import { withNexusAuth, nexusError } from '@/lib/nexus-auth'
import { adminFetchAll, adminFetchUsers } from '@/lib/supabase/admin'
import { toNexusTicket, ticketStatusFromNexus, nexusPaginate } from '@/lib/nexus-mappers'
import { createClient } from '@supabase/supabase-js'

const supabaseAdmin = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!
)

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

  // ── Self-healing user_id (same reasoning as GET /tickets/{id}) ─────────
  // Tickets created before accounts were linked at submit time — or
  // submitted while logged out even though the person has an account —
  // can have a blank user_id despite a real matching account existing.
  // One batched lookup covers every ticket on this page; any match is
  // persisted so future reads don't need to redo it.
  const ticketsNeedingLookup = (tickets ?? []).filter((t: any) => !t.user_id && t.email)
  if (ticketsNeedingLookup.length > 0) {
    const { data: users } = await adminFetchUsers()
    const emailToId = new Map<string, string>()
    for (const u of users ?? []) {
      if (u.email) emailToId.set(u.email.toLowerCase(), u.id)
    }

    const idsToPersist: { ticketId: string; userId: string }[] = []
    for (const t of ticketsNeedingLookup) {
      const matchedId = emailToId.get(t.email.toLowerCase())
      if (matchedId) {
        t.user_id = matchedId
        idsToPersist.push({ ticketId: t.id, userId: matchedId })
      }
    }

    // Best-effort backfill — never block the response on it, and a few
    // concurrent requests racing to backfill the same ticket is harmless
    // (they'd just write the same value). Supabase's query builder returns
    // a PromiseLike (no .catch() of its own), so Promise.resolve(...) wraps
    // it into a real Promise first.
    for (const { ticketId, userId } of idsToPersist) {
      Promise.resolve(
        supabaseAdmin.from('support_tickets').update({ user_id: userId }).eq('id', ticketId)
      ).catch(() => {})
    }
  }

  const mapped = (tickets ?? []).map((t: any) =>
    toNexusTicket({ ...t, last_message_preview: previews[t.id] ?? '' })
  )

  const { items, next_cursor } = nexusPaginate(mapped, limit, cursor)

  return NextResponse.json({ items, ...(next_cursor ? { next_cursor } : {}) })
})