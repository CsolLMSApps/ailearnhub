// app/api/support/v1/users/[id]/billing/events/route.ts
// GET — invoice/payment events for one user (spec v4 §3/§4, scope:
// billing:read; v4.2 addendum §4: works for a guest pseudo-id too — a
// true guest has never completed a purchase by definition, so this is
// always a valid, empty list rather than an error).
// Filters: since, until, type. Capped at the last 12 months per spec v4 §7
// "History period" (build the filters so the window can change without a
// code change, but never return more than 12 months of history).
//
// NOTE: `purchases` has no created_at column — its timestamp column is
// `purchased_at` (see database/schema.sql). Filtering/ordering on
// created_at previously caused a hard "column does not exist" error that
// was silently swallowed, making every real purchase event look like none
// existed.
import { NextResponse } from 'next/server'
import { withNexusAuth, nexusError } from '@/lib/nexus-auth'
import { adminFetchUserById, adminFetchAll } from '@/lib/supabase/admin'
import { toNexusBillingEvent, nexusPaginate, isGuestId } from '@/lib/nexus-mappers'

type RouteContext = { params: Promise<{ id: string }> }

const TWELVE_MONTHS_MS = 365 * 24 * 60 * 60 * 1000

export const GET = withNexusAuth<RouteContext>(
  async (request, _auth, context) => {
    const { id } = await context.params

    // ── Guest pseudo-id (spec v4.2 addendum §4) ──────────────────────────
    if (isGuestId(id)) {
      return NextResponse.json({ items: [] })
    }

    const params = request.nextUrl.searchParams
    const type = params.get('type')
    const limit = Math.min(Number(params.get('limit')) || 50, 100)
    const cursor = params.get('cursor')

    const { data: user, error: userErr } = await adminFetchUserById(id)
    if (userErr) return nexusError(500, 'server_error', userErr.message)
    if (!user) return nexusError(404, 'not_found', 'User not found')

    const twelveMonthsAgo = new Date(Date.now() - TWELVE_MONTHS_MS)
    const requestedSince = params.get('since') ? new Date(params.get('since')!) : null
    const effectiveSince =
      requestedSince && requestedSince > twelveMonthsAgo ? requestedSince : twelveMonthsAgo
    const until = params.get('until') ? new Date(params.get('until')!) : null

    const filters = [
      `user_id=eq.${id}`,
      'select=*',
      `purchased_at=gte.${effectiveSince.toISOString()}`,
      'order=purchased_at.desc',
    ]
    if (until) filters.push(`purchased_at=lte.${until.toISOString()}`)

    const purchasesResult = await adminFetchAll('purchases', filters.join('&'))
    if (purchasesResult.error) {
      return nexusError(500, 'server_error', `Failed to load purchases: ${purchasesResult.error.message}`)
    }
    const coursesResult = await adminFetchAll('courses', 'select=id,title')

    const courseMap: Record<string, string> = {}
    ;(coursesResult.data ?? []).forEach((c: any) => (courseMap[c.id] = c.title))

    let events = (purchasesResult.data ?? []).map((p: any) => toNexusBillingEvent(p, courseMap))
    if (type) events = events.filter((e) => e.type === type)

    const { items, next_cursor } = nexusPaginate(events, limit, cursor)
    return NextResponse.json({ items, ...(next_cursor ? { next_cursor } : {}) })
  },
  { scope: 'billing:read' }
)