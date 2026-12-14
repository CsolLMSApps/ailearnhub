// app/api/support/v1/users/[id]/tickets/route.ts
// GET — all tickets from one user (spec v4 §3; v4.2 addendum §1: works
// for a guest pseudo-id too). Our support_tickets table links a user by
// email (guests can file tickets) and, going forward, by user_id once
// they're logged in — so we match on either, for a real account.
//
// A guest id is NOT a real UUID, so it must never be passed into the
// user_id=eq.<id> filter below — support_tickets.user_id is a UUID column,
// and Postgres would error on "invalid input syntax for type uuid" rather
// than just returning no rows. Guest ids are handled in their own branch,
// matched by email only.
import { NextResponse } from 'next/server'
import { withNexusAuth, nexusError } from '@/lib/nexus-auth'
import { adminFetchUserById, adminFetchAll } from '@/lib/supabase/admin'
import { toNexusTicket, isGuestId, emailFromGuestId } from '@/lib/nexus-mappers'

type RouteContext = { params: Promise<{ id: string }> }

export const GET = withNexusAuth<RouteContext>(async (_request, _auth, context) => {
  const { id } = await context.params

  // ── Guest pseudo-id (spec v4.2 addendum §1) ───────────────────────────
  if (isGuestId(id)) {
    const email = emailFromGuestId(id)
    if (!email) return nexusError(404, 'not_found', 'User not found')

    const { data: tickets, error } = await adminFetchAll(
      'support_tickets',
      `email=eq.${encodeURIComponent(email.toLowerCase())}&select=*`
    )
    if (error) return nexusError(500, 'server_error', error.message)
    if (!tickets || tickets.length === 0) return nexusError(404, 'not_found', 'User not found')

    return NextResponse.json({ items: tickets.map((t: any) => toNexusTicket(t)) })
  }

  // ── Real account ───────────────────────────────────────────────────────
  const { data: user, error: userErr } = await adminFetchUserById(id)
  if (userErr) return nexusError(500, 'server_error', userErr.message)
  if (!user) return nexusError(404, 'not_found', 'User not found')

  const { data: byUserId } = await adminFetchAll('support_tickets', `user_id=eq.${id}&select=*`)
  const { data: byEmail } = await adminFetchAll(
    'support_tickets',
    `email=eq.${encodeURIComponent((user.email ?? '').toLowerCase())}&select=*`
  )

  const seen = new Set<string>()
  const all = [...(byUserId ?? []), ...(byEmail ?? [])].filter((t: any) => {
    if (seen.has(t.id)) return false
    seen.add(t.id)
    return true
  })

  return NextResponse.json({ items: all.map((t: any) => toNexusTicket(t)) })
})