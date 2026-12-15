// app/api/support/v1/users/[id]/sections/route.ts
// GET — app-specific user data, in the Nexus's standard section layout
// (spec v4 §3/§9; v4.2 addendum §4: works for a guest pseudo-id too — a
// true guest has no purchases/progress/quiz data by definition, so their
// sections are the same three ids, just empty, rather than an error).
// Uses the 'support' scope (same as the rest of the Support API) —
// sections aren't billing or activity data, just the course/progress info
// support already sees in the admin panel.
//
// NOTE: `purchases` has no created_at column — its timestamp column is
// `purchased_at` (see database/schema.sql). The "Started" column below was
// previously reading the wrong field and would always show "—".
import { NextResponse } from 'next/server'
import { withNexusAuth, nexusError } from '@/lib/nexus-auth'
import { adminFetchUserById, adminFetchAll } from '@/lib/supabase/admin'
import { isGuestId } from '@/lib/nexus-mappers'

type RouteContext = { params: Promise<{ id: string }> }

function formatDate(iso: string | null | undefined): string {
  if (!iso) return '—'
  return new Date(iso).toISOString().slice(0, 10) // YYYY-MM-DD
}

function emptySections() {
  return [
    {
      id: 'enrollments',
      title: 'Enrollments',
      layout: 'table',
      data: {
        columns: [
          { key: 'course', label: 'Course' },
          { key: 'access', label: 'Access' },
          { key: 'started', label: 'Started' },
        ],
        rows: [],
      },
    },
    {
      id: 'progress',
      title: 'Progress',
      layout: 'table',
      data: {
        columns: [
          { key: 'course', label: 'Course' },
          { key: 'percent_complete', label: '% Complete' },
          { key: 'last_activity', label: 'Last Activity' },
        ],
        rows: [],
      },
    },
    {
      id: 'quiz_results',
      title: 'Quiz Results',
      layout: 'table',
      data: {
        columns: [
          { key: 'course', label: 'Course' },
          { key: 'score', label: 'Score' },
          { key: 'date', label: 'Date' },
          { key: 'result', label: 'Result' },
        ],
        rows: [],
      },
    },
  ]
}

export const GET = withNexusAuth<RouteContext>(async (_request, _auth, context) => {
  const { id } = await context.params

  // ── Guest pseudo-id (spec v4.2 addendum §4) ──────────────────────────
  if (isGuestId(id)) {
    return NextResponse.json({ sections: emptySections() })
  }

  const { data: user, error: userErr } = await adminFetchUserById(id)
  if (userErr) return nexusError(500, 'server_error', userErr.message)
  if (!user) return nexusError(404, 'not_found', 'User not found')

  const [purchasesResult, progressResult, quizResult, coursesResult] = await Promise.all([
    adminFetchAll('purchases', `user_id=eq.${id}&status=eq.completed&select=*`),
    adminFetchAll('progress', `user_id=eq.${id}&select=*`),
    adminFetchAll('quiz_results', `user_id=eq.${id}&select=*&order=completed_at.desc`),
    adminFetchAll('courses', 'select=id,title'),
  ])

  // Surface a real failure instead of silently showing empty sections.
  for (const [label, result] of [
    ['purchases', purchasesResult],
    ['progress', progressResult],
    ['quiz_results', quizResult],
  ] as const) {
    if (result.error) {
      return nexusError(500, 'server_error', `Failed to load ${label}: ${result.error.message}`)
    }
  }

  const courseMap: Record<string, string> = {}
  ;(coursesResult.data ?? []).forEach((c: any) => (courseMap[c.id] = c.title))

  const enrollments = {
    id: 'enrollments',
    title: 'Enrollments',
    layout: 'table',
    data: {
      columns: [
        { key: 'course', label: 'Course' },
        { key: 'access', label: 'Access' },
        { key: 'started', label: 'Started' },
      ],
      rows: (purchasesResult.data ?? []).map((p: any) => ({
        course: courseMap[p.course_id] ?? 'Unknown course',
        access: 'Full access',
        started: formatDate(p.purchased_at),
      })),
    },
  }

  const progress = {
    id: 'progress',
    title: 'Progress',
    layout: 'table',
    data: {
      columns: [
        { key: 'course', label: 'Course' },
        { key: 'percent_complete', label: '% Complete' },
        { key: 'last_activity', label: 'Last Activity' },
      ],
      rows: (progressResult.data ?? []).map((p: any) => ({
        course: courseMap[p.course_id] ?? 'Unknown course',
        percent_complete: `${p.completion_percentage ?? 0}%`,
        last_activity: formatDate(p.updated_at ?? p.created_at),
      })),
    },
  }

  const quizSection = {
    id: 'quiz_results',
    title: 'Quiz Results',
    layout: 'table',
    data: {
      columns: [
        { key: 'course', label: 'Course' },
        { key: 'score', label: 'Score' },
        { key: 'date', label: 'Date' },
        { key: 'result', label: 'Result' },
      ],
      rows: (quizResult.data ?? []).map((q: any) => ({
        course: courseMap[q.course_id] ?? 'Unknown course',
        score: q.percentage != null ? `${q.percentage}%` : '—',
        date: formatDate(q.completed_at),
        result: q.passed ? 'Pass' : 'Fail',
        status: q.passed ? 'ok' : 'warning',
      })),
    },
  }

  return NextResponse.json({ sections: [enrollments, progress, quizSection] })
})
