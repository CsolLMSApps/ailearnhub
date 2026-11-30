// app/api/support/v1/users/[id]/route.ts
// GET — basic user profile
import { NextResponse } from 'next/server'
import { withNexusAuth, nexusError } from '@/lib/nexus-auth'
import { adminFetchUserById, adminFetchAll } from '@/lib/supabase/admin'
import { toNexusUser } from '@/lib/nexus-mappers'

type RouteContext = { params: Promise<{ id: string }> }

export const GET = withNexusAuth<RouteContext>(async (_request, _auth, context) => {
  const { id } = await context.params

  const { data: user, error } = await adminFetchUserById(id)
  if (error) return nexusError(500, 'server_error', error.message)
  if (!user) return nexusError(404, 'not_found', 'User not found')

  const [{ data: purchases }, { data: courses }] = await Promise.all([
    adminFetchAll('purchases', `user_id=eq.${id}&select=course_id`),
    adminFetchAll('courses', 'select=id,title'),
  ])
  const courseMap: Record<string, string> = {}
  ;(courses ?? []).forEach((c: any) => (courseMap[c.id] = c.title))

  return NextResponse.json({ user: toNexusUser(user, purchases ?? [], courseMap) })
})