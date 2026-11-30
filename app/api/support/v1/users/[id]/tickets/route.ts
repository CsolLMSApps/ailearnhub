// app/api/support/v1/users/[id]/tickets/route.ts
// GET — all tickets from one user. Our support_tickets table links a user
// by email (guests can file tickets) and, going forward, by user_id once
// they're logged in — so we match on either.
import { NextResponse } from 'next/server'
import { withNexusAuth, nexusError } from '@/lib/nexus-auth'
import { adminFetchUserById, adminFetchAll } from '@/lib/supabase/admin'
import { toNexusTicket } from '@/lib/nexus-mappers'

type RouteContext = { params: Promise<{ id: string }> }

export const GET = withNexusAuth<RouteContext>(async (_request, _auth, context) => {
  const { id } = await context.params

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