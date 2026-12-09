// app/api/support/v1/users/[id]/activity/route.ts
// GET — user activity timeline (spec v4 §3/§4, now required, scope: activity:read)
//
// There's no dedicated activity-log table in this app, so this composes
// real events from what genuinely exists rather than fabricating data:
//   - signup:   auth user's created_at
//   - sign_in:  auth user's last_sign_in_at (Supabase only retains the most
//               recent sign-in, not full history — a known limitation)
//   - payment:  one event per completed row in `purchases`
//   - action:   one event per row in `quiz_results` (quiz attempts/passes)
//   - ticket:   one event per support ticket the user opened
// Filters: since, until, type. Capped at 12 months per spec v4 §7.
import { NextResponse } from 'next/server'
import { withNexusAuth, nexusError } from '@/lib/nexus-auth'
import { adminFetchUserById, adminFetchAll } from '@/lib/supabase/admin'
import { toNexusActivityEvent, nexusPaginate } from '@/lib/nexus-mappers'

type RouteContext = { params: Promise<{ id: string }> }

const TWELVE_MONTHS_MS = 365 * 24 * 60 * 60 * 1000

export const GET = withNexusAuth<RouteContext>(
  async (request, _auth, context) => {
    const { id } = await context.params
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
    const until = params.get('until') ? new Date(params.get('until')!) : new Date()

    const userEmail = (user.email ?? '').toLowerCase()

    const [
      { data: purchases },
      { data: courses },
      { data: quizResults },
      { data: ticketsByUserId },
      { data: ticketsByEmail },
    ] = await Promise.all([
      adminFetchAll('purchases', `user_id=eq.${id}&status=eq.completed&select=*`),
      adminFetchAll('courses', 'select=id,title'),
      adminFetchAll('quiz_results', `user_id=eq.${id}&select=*`),
      adminFetchAll('support_tickets', `user_id=eq.${id}&select=id,subject,created_at`),
      adminFetchAll('support_tickets', `email=eq.${encodeURIComponent(userEmail)}&select=id,subject,created_at`),
    ])

    const courseMap: Record<string, string> = {}
    ;(courses ?? []).forEach((c: any) => (courseMap[c.id] = c.title))

    const events: ReturnType<typeof toNexusActivityEvent>[] = []

    if (user.created_at) {
      events.push(toNexusActivityEvent({
        id: `signup-${user.id}`,
        type: 'signup',
        occurred_at: user.created_at,
        summary: 'Account created',
      }))
    }

    if (user.last_sign_in_at) {
      events.push(toNexusActivityEvent({
        id: `signin-${user.id}-${user.last_sign_in_at}`,
        type: 'sign_in',
        occurred_at: user.last_sign_in_at,
        summary: 'Signed in',
      }))
    }

    for (const p of purchases ?? []) {
      events.push(toNexusActivityEvent({
        id: `payment-${p.id}`,
        type: 'payment',
        occurred_at: p.created_at,
        summary: `Purchased ${courseMap[p.course_id] ?? 'a course'}`,
        area: 'billing',
        outcome: 'success',
      }))
    }

    for (const q of quizResults ?? []) {
      events.push(toNexusActivityEvent({
        id: `quiz-${q.id}`,
        type: 'action',
        occurred_at: q.completed_at || q.created_at || new Date().toISOString(),
        summary: `${q.passed ? 'Passed' : 'Attempted'} quiz for ${courseMap[q.course_id] ?? 'a course'}${
          q.percentage != null ? ` (${q.percentage}%)` : ''
        }`,
        area: 'quiz',
        outcome: q.passed ? 'success' : 'failed',
      }))
    }

    const seenTicketIds = new Set<string>()
    for (const t of [...(ticketsByUserId ?? []), ...(ticketsByEmail ?? [])]) {
      if (seenTicketIds.has(t.id)) continue
      seenTicketIds.add(t.id)
      events.push(toNexusActivityEvent({
        id: `ticket-${t.id}`,
        type: 'ticket',
        occurred_at: t.created_at,
        summary: `Opened support ticket: ${t.subject}`,
        area: 'support',
      }))
    }

    let filtered = events.filter((e) => {
      const t = new Date(e.occurred_at).getTime()
      return t >= effectiveSince.getTime() && t <= until.getTime()
    })
    if (type) filtered = filtered.filter((e) => e.type === type)
    filtered.sort((a, b) => new Date(b.occurred_at).getTime() - new Date(a.occurred_at).getTime())

    const { items, next_cursor } = nexusPaginate(filtered, limit, cursor)
    return NextResponse.json({ items, ...(next_cursor ? { next_cursor } : {}) })
  },
  { scope: 'activity:read' }
)