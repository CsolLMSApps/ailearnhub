// app/api/support/v1/users/[id]/route.ts
// GET — basic user profile (spec v4 §3/§4; v4.2 addendum §1/§2/§3:
// resolves guest pseudo-ids too, tags account_type, and reports
// previous_ids for a registered account that has ticket history under
// the same email — in case the Nexus saw them as a guest before)
import { NextResponse } from 'next/server'
import { withNexusAuth, nexusError } from '@/lib/nexus-auth'
import { adminFetchUserById, adminFetchAll } from '@/lib/supabase/admin'
import {
  toNexusUser,
  toNexusGuestUser,
  isGuestId,
  emailFromGuestId,
  guestId,
} from '@/lib/nexus-mappers'

type RouteContext = { params: Promise<{ id: string }> }

export const GET = withNexusAuth<RouteContext>(async (_request, _auth, context) => {
  const { id } = await context.params

  // ── Guest pseudo-id (spec v4.2 addendum §1) ───────────────────────────
  // id never reached a real Supabase Auth account — it's one of our own
  // "g-<base64url email>" ids. Build the profile purely from ticket
  // history, since that's the only data a true guest has.
  if (isGuestId(id)) {
    const email = emailFromGuestId(id)
    if (!email) return nexusError(404, 'not_found', 'User not found')

    const { data: tickets, error } = await adminFetchAll(
      'support_tickets',
      `email=eq.${encodeURIComponent(email.toLowerCase())}&select=id,name,email,created_at`
    )
    if (error) return nexusError(500, 'server_error', error.message)
    if (!tickets || tickets.length === 0) return nexusError(404, 'not_found', 'User not found')

    return NextResponse.json({ user: toNexusGuestUser(email, tickets) })
  }

  // ── Real account ───────────────────────────────────────────────────────
  const { data: user, error } = await adminFetchUserById(id)
  if (error) return nexusError(500, 'server_error', error.message)
  if (!user) return nexusError(404, 'not_found', 'User not found')

  const [{ data: purchases }, { data: courses }, { data: ticketsByEmail }] = await Promise.all([
    adminFetchAll('purchases', `user_id=eq.${id}&select=course_id`),
    adminFetchAll('courses', 'select=id,title'),
    adminFetchAll(
      'support_tickets',
      `email=eq.${encodeURIComponent((user.email ?? '').toLowerCase())}&select=id&limit=1`
    ),
  ])

  const courseMap: Record<string, string> = {}
  ;(courses ?? []).forEach((c: any) => (courseMap[c.id] = c.title))

  // spec v4.2 addendum §3: if this email has ever appeared on a ticket,
  // the guest pseudo-id derived from it is worth reporting as a previous
  // id — harmless even if the Nexus never actually saw that exact id.
  const previousIds = (ticketsByEmail ?? []).length > 0 && user.email ? [guestId(user.email)] : []

  return NextResponse.json({
    user: toNexusUser(user, purchases ?? [], courseMap, { previousIds }),
  })
})
