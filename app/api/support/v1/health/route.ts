// app/api/support/v1/health/route.ts
// Required by spec §3. Used by the Nexus for monitoring.
// v4 adds `capabilities` so the Nexus knows which optional parts of the
// Support API this app offers, without a separate call.
import { NextResponse } from 'next/server'
import { withNexusAuth } from '@/lib/nexus-auth'

export const GET = withNexusAuth(
  async () => {
    return NextResponse.json({
      status: 'ok',
      service: 'ailearnhub.io',
      time: new Date().toISOString(),
      capabilities: {
        billing: true,
        activity: true,
        sections: true,
        actions: false,
      },
    })
  },
  { scope: null }
)