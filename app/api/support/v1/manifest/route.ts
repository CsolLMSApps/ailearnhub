// app/api/support/v1/manifest/route.ts
// GET /manifest — describes this app to the Nexus (spec v4 §3/§9, new).
// No scope required — this is static metadata, not user data.
import { NextResponse } from 'next/server'
import { withNexusAuth } from '@/lib/nexus-auth'

export const GET = withNexusAuth(
  async () => {
    return NextResponse.json({
      app_name: 'AI Learn Hub',
      user_label: 'student',
      spec_version: '4',
      capabilities: {
        billing: true,
        activity: true,
        sections: true,
        actions: false, // POST /users/{id}/actions not built
      },
      sections: [
        { id: 'enrollments', title: 'Enrollments', layout: 'table' },
        { id: 'progress', title: 'Progress', layout: 'table' },
        { id: 'quiz_results', title: 'Quiz Results', layout: 'table' },
      ],
      admin_url: `${process.env.NEXT_PUBLIC_SITE_URL}/admin`,
      status_page_url: null, // this app exposes GET /status instead
    })
  },
  { scope: null }
)