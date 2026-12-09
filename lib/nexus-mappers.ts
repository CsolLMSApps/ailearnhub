// lib/nexus-mappers.ts
//
// Maps AILearnHub's internal rows onto the exact field names the
// Application Nexus spec requires (§4, and the v4 additions in §4/§9:
// billing summary, billing event, activity event, email_verified).
// Internal fields can be richer, but these must never be renamed or dropped.

// support_tickets.status today is 'open' | 'replied' | 'closed'.
// Spec wants 'open' | 'pending' | 'resolved' | 'closed'. 'replied' (we've
// answered, waiting on the user) maps to 'pending'; we don't have a
// distinct 'resolved' yet, so 'closed' covers both for now.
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

/** Shared by toNexusUser and toNexusBillingSummary so both agree on what
 *  "plan" means for a one-time-purchase business (no subscriptions). */
function describePlan(purchases: any[], courseMap: Record<string, string>): string {
  if (purchases.length === 0) return 'free'
  return purchases.map((p) => courseMap[p.course_id]).filter(Boolean).join(', ') || 'purchased'
}

export function toNexusUser(authUser: any, purchases: any[], courseMap: Record<string, string>) {
  return {
    id: authUser.id,
    name: authUser.user_metadata?.full_name ?? authUser.email?.split('@')[0] ?? 'Unknown',
    email: authUser.email,
    plan: describePlan(purchases, courseMap),
    account_status: authUser.banned_until ? 'suspended' : 'active',
    created_at: authUser.created_at,
    last_active_at: authUser.last_sign_in_at ?? null,
    admin_url: `${process.env.NEXT_PUBLIC_SITE_URL}/admin/users?q=${encodeURIComponent(authUser.email ?? '')}`,
    // spec v4 §4 (new): true only once Supabase confirms the address.
    email_verified: !!authUser.email_confirmed_at,
  }
}

/**
 * Billing summary (spec v4 §4, new).
 *
 * AI Learn Hub sells one-time course purchases via Stripe Checkout — there
 * is no subscription table, so several fields are honestly constant rather
 * than computed: billing_period is always 'one_time' (nothing recurs),
 * amount_due is always "0.00" (a completed one-time purchase never leaves
 * a balance), and next_renewal_at/current_period_end are always null.
 * payment_method_type assumes 'card' (the only method Stripe Checkout is
 * configured for here) once at least one purchase exists.
 */
export function toNexusBillingSummary(
  userId: string,
  purchases: any[],
  courseMap: Record<string, string>
) {
  const latest = purchases[0] // caller passes purchases sorted newest-first

  return {
    user_id: userId,
    plan: describePlan(purchases, courseMap),
    plan_status: purchases.length > 0 ? 'active' : 'none',
    billing_period: 'one_time',
    next_renewal_at: null,
    current_period_end: null,
    amount_due: '0.00',
    currency: (latest?.currency ?? 'usd').toUpperCase(),
    payment_method_type: purchases.length > 0 ? 'card' : 'none',
    billing_admin_url: `${process.env.NEXT_PUBLIC_SITE_URL}/admin/purchases?q=${encodeURIComponent(userId)}`,
  }
}

const PURCHASE_STATUS_TO_EVENT: Record<string, { type: string; status: string }> = {
  completed: { type: 'payment_succeeded', status: 'paid' },
  refunded: { type: 'refunded', status: 'refunded' },
  failed: { type: 'payment_failed', status: 'failed' },
}

/** Billing event (spec v4 §4, new) — one per row in `purchases`. */
export function toNexusBillingEvent(purchase: any, courseMap: Record<string, string>) {
  const mapped = PURCHASE_STATUS_TO_EVENT[purchase.status] ?? { type: 'invoice_created', status: 'open' }
  const courseTitle = courseMap[purchase.course_id] ?? 'Course'

  return {
    id: purchase.id,
    type: mapped.type,
    occurred_at: purchase.created_at,
    amount: ((purchase.amount_paid ?? 0) / 100).toFixed(2), // Stripe amounts are stored in cents
    currency: (purchase.currency ?? 'usd').toUpperCase(),
    status: mapped.status,
    invoice_number: null, // no separate invoice numbering exists today
    description: `${courseTitle} purchase`,
    failure_reason: purchase.status === 'failed' ? 'other' : null,
  }
}

/**
 * Activity event (spec v4 §4, new). Unlike the mappers above, there's no
 * single source table for "activity" — a route composes events from
 * several sources (signup, sign-in, purchases, quiz/progress). This
 * function just normalizes whatever the caller built so every event has
 * the exact required shape and no required field is ever missing.
 */
export function toNexusActivityEvent(event: {
  id: string
  type: 'signup' | 'sign_in' | 'sign_in_failed' | 'action' | 'error' | 'plan_change' | 'payment' | 'ticket' | 'other'
  occurred_at: string
  summary: string
  area?: string | null
  outcome?: 'success' | 'failed' | null
  device?: string | null
  country?: string | null
}) {
  return {
    id: event.id,
    type: event.type,
    occurred_at: event.occurred_at,
    summary: event.summary.slice(0, 200),
    area: event.area ?? null,
    outcome: event.outcome ?? null,
    device: event.device ?? null,
    country: event.country ?? null,
  }
}

export function nexusPaginate<T>(items: T[], limit: number, cursor: string | null) {
  const start = cursor ? Number(Buffer.from(cursor, 'base64url').toString()) : 0
  const page = items.slice(start, start + limit)
  const nextIndex = start + limit
  const next_cursor = nextIndex < items.length ? Buffer.from(String(nextIndex)).toString('base64url') : undefined
  return { items: page, next_cursor }
}