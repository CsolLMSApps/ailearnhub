// lib/nexus-mappers.ts
//
// Maps AILearnHub's internal rows onto the exact field names the
// Application Nexus spec requires (§4). Internal fields can be richer,
// but these must never be renamed or dropped.

const STATUS_TO_NEXUS: Record<string, string> = {
  open: 'open',
  replied: 'pending',
  closed: 'closed',
}
const STATUS_FROM_NEXUS: Record<string, string> = {
  open: 'open',
  pending: 'replied',
  resolved: 'closed',
  closed: 'closed',
}

export function ticketStatusToNexus(status: string): string {
  return STATUS_TO_NEXUS[status] ?? status
}

export function ticketStatusFromNexus(status: string): string | null {
  return STATUS_FROM_NEXUS[status] ?? null
}

export function toNexusTicket(row: any) {
  return {
    id: row.id,
    subject: row.subject,
    status: ticketStatusToNexus(row.status),
    priority: row.priority ?? 'normal',
    channel: row.channel ?? 'form',
    user_id: row.user_id ?? null,
    user_email: row.email,
    assignee: row.assignee ?? null,
    created_at: row.created_at,
    updated_at: row.updated_at,
    last_message_preview: (row.last_message_preview ?? '').slice(0, 200),
  }
}

export function toNexusMessage(row: any) {
  return {
    id: row.id,
    ticket_id: row.ticket_id,
    type: row.type ?? (row.direction === 'inbound' ? 'user' : 'reply'),
    author: row.sender_name ?? row.sender_email ?? 'unknown',
    body_text: row.body,
    body_html: null,
    attachments: row.attachments ?? [],
    created_at: row.created_at,
  }
}

export function toNexusUser(authUser: any, purchases: any[], courseMap: Record<string, string>) {
  const plan = purchases.length > 0
    ? purchases.map((p) => courseMap[p.course_id]).filter(Boolean).join(', ') || 'purchased'
    : 'free'

  return {
    id: authUser.id,
    name: authUser.user_metadata?.full_name ?? authUser.email?.split('@')[0] ?? 'Unknown',
    email: authUser.email,
    plan,
    account_status: authUser.banned_until ? 'suspended' : 'active',
    created_at: authUser.created_at,
    last_active_at: authUser.last_sign_in_at ?? null,
    admin_url: `${process.env.NEXT_PUBLIC_SITE_URL}/admin/users?q=${encodeURIComponent(authUser.email ?? '')}`,
  }
}

export function nexusPaginate<T>(items: T[], limit: number, cursor: string | null) {
  const start = cursor ? Number(Buffer.from(cursor, 'base64url').toString()) : 0
  const page = items.slice(start, start + limit)
  const nextIndex = start + limit
  const next_cursor = nextIndex < items.length ? Buffer.from(String(nextIndex)).toString('base64url') : undefined
  return { items: page, next_cursor }
}