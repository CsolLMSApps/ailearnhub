// app/api/support/v1/users/route.ts
// GET /users — find a user by email or q (spec v4 §3; v4.2 addendum §1:
// the same person must be findable by email even with no account — falls
// back to a guest pseudo-profile built from ticket history)
import { NextResponse } from 'next/server'
import { withNexusAuth, nexusError } from '@/lib/nexus-auth'
import { adminFetchUsers, adminFetchAll } from '@/lib/supabase/admin'
import { toNexusUser, toNexusGuestUser, nexusPaginate } from '@/lib/nexus-mappers'

export const GET = withNexusAuth(async (request) => {
  const params = request.nextUrl.searchParams
  const email = params.get('email')?.toLowerCase()
  const q = params.get('q')?.toLowerCase()
  const limit = Math.min(Number(params.get('limit')) || 50, 100)
  const cursor = params.get('cursor')

  if (!email && !q) {
    return nexusError(400, 'bad_request', 'Provide email or q to search users')
  }

  const { data: users, error } = await adminFetchUsers()
  if (error) return nexusError(500, 'server_error', error.message)

  const term = email ?? q!
  const matches = users.filter((u: any) => (u.email ?? '').toLowerCase().includes(term))

  const [{ data: purchases }, { data: courses }] = await Promise.all([
    adminFetchAll('purchases', 'select=user_id,course_id'),
    adminFetchAll('courses', 'select=id,title'),
  ])
  const courseMap: Record<string, string> = {}
  ;(courses ?? []).forEach((c: any) => (courseMap[c.id] = c.title))

  let mapped = matches.map((u: any) =>
    toNexusUser(u, (purchases ?? []).filter((p: any) => p.user_id === u.id), courseMap)
  )

  // ── Guest fallback (spec v4.2 addendum §1) ────────────────────────────
  // An exact email search that finds no registered account might still be
  // a real person — just one who's only ever contacted support as a guest
  // (or paid as a guest with no password set). Only applies to an exact
  // `email` search, not a loose `q` substring search, since a guest
  // pseudo-profile only makes sense for one known email address.
  if (mapped.length === 0 && email) {
    const { data: tickets } = await adminFetchAll(
      'support_tickets',
      `email=eq.${encodeURIComponent(email)}&select=id,name,email,created_at`
    )
    if (tickets && tickets.length > 0) {
      mapped = [toNexusGuestUser(email, tickets)]
    }
  }

  const { items, next_cursor } = nexusPaginate(mapped, limit, cursor)
  return NextResponse.json({ items, ...(next_cursor ? { next_cursor } : {}) })
})
