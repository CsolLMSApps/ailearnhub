// app/api/support/v1/users/[id]/billing/route.ts
// GET — billing summary for one user (spec v4 §3/§4, scope: billing:read;
// v4.2 addendum §4: works for a guest pseudo-id too — "billing... work
// for guests exactly as for registered users." A true guest here has, by
// definition, never completed a purchase (Stripe Checkout immediately
// creates a real account on success — see
// app/api/stripe/webhook/route.ts), so their summary is always a valid,
// empty one rather than an error. No database query is even needed for
// that case.
//
// Fetches the user's FULL purchase history (any status) for a real
// account — not just completed ones — because the v4.1 addendum's
// `items` list needs to show refunded/pending purchases too.
// toNexusBillingSummary filters internally wherever only completed
// purchases should count (plan, plan_status, last_payment_at, total_paid,
// payment_method_type).
//
// NOTE: `purchases` is ordered by `purchased_at`, NOT `created_at` — the
// table has no created_at column at all (see database/schema.sql). That
// mismatch previously caused a hard "column does not exist" error that was
// silently swallowed, making every real purchase look like none existed.
import { NextResponse } from 'next/server'
import { withNexusAuth, nexusError } from '@/lib/nexus-auth'
import { adminFetchUserById, adminFetchAll } from '@/lib/supabase/admin'
import { toNexusBillingSummary, isGuestId } from '@/lib/nexus-mappers'

type RouteContext = { params: Promise<{ id: string }> }

export const GET = withNexusAuth<RouteContext>(
  async (_request, _auth, context) => {
    const { id } = await context.params

    // ── Guest pseudo-id (spec v4.2 addendum §4) ──────────────────────────
    if (isGuestId(id)) {
      return NextResponse.json({ billing: toNexusBillingSummary(id, [], {}) })
    }

    const { data: user, error } = await adminFetchUserById(id)
    if (error) return nexusError(500, 'server_error', error.message)
    if (!user) return nexusError(404, 'not_found', 'User not found')

    const [purchasesResult, coursesResult] = await Promise.all([
      adminFetchAll('purchases', `user_id=eq.${id}&select=*&order=purchased_at.desc`),
      adminFetchAll('courses', 'select=id,title'),
    ])

    // Surface a real failure instead of silently treating it as "no
    // purchases" — a previous version destructured only `data` here and
    // threw away `error`, which is exactly how a genuine query failure
    // could masquerade as an empty billing summary.
    if (purchasesResult.error) {
      return nexusError(500, 'server_error', `Failed to load purchases: ${purchasesResult.error.message}`)
    }

    const courseMap: Record<string, string> = {}
    ;(coursesResult.data ?? []).forEach((c: any) => (courseMap[c.id] = c.title))

    return NextResponse.json({
      billing: toNexusBillingSummary(id, purchasesResult.data ?? [], courseMap),
    })
  },
  { scope: 'billing:read' }
)