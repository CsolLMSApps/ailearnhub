// app/api/support/v1/users/[id]/billing/route.ts
// GET — billing summary for one user (spec v4 §3/§4, new, scope: billing:read)
//
// Fetches the user's FULL purchase history (any status) — not just
// completed ones — because the v4.1 addendum's `items` list needs to show
// refunded/pending purchases too, not only active ones. toNexusBillingSummary
// filters internally wherever only completed purchases should count
// (plan, plan_status, last_payment_at, total_paid, payment_method_type).
import { NextResponse } from 'next/server'
import { withNexusAuth, nexusError } from '@/lib/nexus-auth'
import { adminFetchUserById, adminFetchAll } from '@/lib/supabase/admin'
import { toNexusBillingSummary } from '@/lib/nexus-mappers'

type RouteContext = { params: Promise<{ id: string }> }

export const GET = withNexusAuth<RouteContext>(
  async (_request, _auth, context) => {
    const { id } = await context.params

    const { data: user, error } = await adminFetchUserById(id)
    if (error) return nexusError(500, 'server_error', error.message)
    if (!user) return nexusError(404, 'not_found', 'User not found')

    const [{ data: purchases }, { data: courses }] = await Promise.all([
      adminFetchAll('purchases', `user_id=eq.${id}&select=*&order=created_at.desc`),
      adminFetchAll('courses', 'select=id,title'),
    ])

    const courseMap: Record<string, string> = {}
    ;(courses ?? []).forEach((c: any) => (courseMap[c.id] = c.title))

    return NextResponse.json({ billing: toNexusBillingSummary(id, purchases ?? [], courseMap) })
  },
  { scope: 'billing:read' }
)