// app/api/support/v1/status/route.ts
// GET /status — current operational state (spec v4 §3/§9, recommended, new).
// This app has no automated outage detection, so it always reports
// 'operational' — a human would need to be the one to say otherwise, which
// isn't wired up yet. No scope required, same as /health and /manifest.
import { NextResponse } from 'next/server'
import { withNexusAuth } from '@/lib/nexus-auth'

export const GET = withNexusAuth(
  async () => {
    return NextResponse.json({
      state: 'operational',
      message: '',
      updated_at: new Date().toISOString(),
    })
  },
  { scope: null }
)