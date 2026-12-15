// lib/nexus-mappers.ts
//
// Maps AILearnHub's internal rows onto the exact field names the
// Application Nexus spec requires (§4, and the v4 additions in §4/§9:
// billing summary, billing event, activity event, email_verified; the
// v4.1 addendum's optional billing fields: items, last_payment_at,
// total_paid on the summary, and item_name/item_type/payment_method_type/
// document_number/receipt_status/receipt_sent_at/invoice_sent_at/sent_to
// on each event; and the v4.2 addendum's guest-identity support: every
// person — even one with no Supabase Auth account — gets a stable,
// findable id and an account_type field).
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

// ── Guest identity (spec v4.2 addendum) ───────────────────────────────────
//
// A person who contacts support before ever creating an account (or who
// pays as a guest via Stripe Checkout with no password set) has no row in
// Supabase Auth we can give out a UUID for. Rather than adding a new
// "guest_users" table, we derive a stable, reversible pseudo-id straight
// from their email: base64url-encoding it means the same email always
// produces the same id (so it's genuinely stable across calls, as the
// spec requires), and we can decode it straight back to the email with no
// lookup table at all. "g-" prefix makes it visually obvious which ids are
// real Supabase Auth UUIDs and which are guest pseudo-ids.
const GUEST_ID_PREFIX = 'g-'

export function guestId(email: string): string {
  return GUEST_ID_PREFIX + Buffer.from(email.trim().toLowerCase()).toString('base64url')
}

export function isGuestId(id: string): boolean {
  return typeof id === 'string' && id.startsWith(GUEST_ID_PREFIX)
}

/** Returns the email a guest id was derived from, or null if `id` isn't a
 *  guest id (e.g. it's a real Supabase Auth UUID) or fails to decode. */
export function emailFromGuestId(id: string): string | null {
  if (!isGuestId(id)) return null
  try {
    const email = Buffer.from(id.slice(GUEST_ID_PREFIX.length), 'base64url').toString('utf8')
    return email.includes('@') ? email : null
  } catch {
    return null
  }
}

export function toNexusTicket(row: any) {
  return {
    id: row.id,
    subject: row.subject,
    status: ticketStatusToNexus(row.status),
    priority: row.priority ?? 'normal',
    channel: row.channel ?? 'form',
    // Spec v4.2 addendum §5: every ticket must carry a user_id, even for a
    // guest with no account — "a ticket with only an email is the main
    // cause of the 'details not available' note in the Nexus." A real
    // account (resolved by the route, by user_id or by email match) always
    // wins; only when neither exists do we fall back to the guest id.
    user_id: row.user_id ?? (row.email ? guestId(row.email) : null),
    user_email: row.email,
    // Extra field, not in the spec's required Ticket shape — spec v4 §4
    // explicitly allows apps to add extra fields beyond the required ones
    // ("Apps may add extra fields, but must never rename or drop the
    // fields below"). This is the name the person gave on the contact
    // form, already stored on every support_tickets row. Without it, the
    // Nexus only has user_id/user_email to identify "who sent this,"
    // which is why the ticket header was showing the raw UUID instead of
    // a name.
    user_name: row.name ?? null,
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
 *  "plan" means for a one-time-purchase business (no subscriptions).
 *  Takes only completed purchases — a refunded or failed one never counts
 *  toward what the user currently has access to. */
function describePlan(completedPurchases: any[], courseMap: Record<string, string>): string {
  if (completedPurchases.length === 0) return 'free'
  return completedPurchases.map((p) => courseMap[p.course_id]).filter(Boolean).join(', ') || 'purchased'
}

/**
 * User (spec v4 §4; v4.2 addendum §2 adds account_type, §3 adds
 * previous_ids). This is only ever called for a REAL Supabase Auth
 * account, so account_type is always 'registered' here — a guest with no
 * account goes through toNexusGuestUser instead.
 *
 * `previousIds`, when given, lists guest pseudo-ids this same email used
 * to be known by before this account existed (per the addendum's example:
 * "If the id changes, return the new user with previous_ids listing the
 * old ones"). Omitted entirely when there's nothing to report, since the
 * field is optional.
 */
export function toNexusUser(
  authUser: any,
  purchases: any[],
  courseMap: Record<string, string>,
  options: { previousIds?: string[] } = {}
) {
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
    // spec v4.2 addendum §2: always 'registered' here (see docstring above).
    account_type: 'registered',
    ...(options.previousIds && options.previousIds.length > 0
      ? { previous_ids: options.previousIds }
      : {}),
  }
}

/**
 * Guest user (spec v4.2 addendum §1/§2) — for a person with no Supabase
 * Auth account at all, built entirely from their support-ticket history
 * (name/email they gave on the contact form), since that's the only data
 * that exists for them. Always account_type: 'guest', plan: 'free' and
 * email_verified: false — a contact-form email is never verified, and a
 * true guest (by this app's own model) has never completed a purchase,
 * since a successful Stripe Checkout immediately creates a real account
 * (see app/api/stripe/webhook/route.ts's resolveOrCreateUser) — so there
 * is no such thing as a guest with billing history here.
 */
export function toNexusGuestUser(email: string, tickets: any[]) {
  const sorted = [...tickets].sort(
    (a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime()
  )
  const first = sorted[0]
  const last = sorted[sorted.length - 1]

  return {
    id: guestId(email),
    name: last?.name ?? first?.name ?? email.split('@')[0],
    email,
    plan: 'free',
    account_status: 'active',
    created_at: first?.created_at ?? new Date().toISOString(),
    last_active_at: last?.created_at ?? null,
    admin_url: `${process.env.NEXT_PUBLIC_SITE_URL}/admin/support?q=${encodeURIComponent(email)}`,
    email_verified: false,
    account_type: 'guest',
  }
}

const ITEM_STATUS_FROM_PURCHASE: Record<string, string> = {
  completed: 'active',
  refunded: 'refunded',
  failed: 'pending',
}

/**
 * Billing summary (spec v4 §4, new; spec v4.1 addendum §3 adds items,
 * last_payment_at, total_paid).
 *
 * NOTE: the `purchases` table's timestamp column is `purchased_at`, NOT
 * `created_at` (see database/schema.sql) — every admin page in this app
 * already queries it that way. An earlier version of this file and the
 * routes that call it incorrectly assumed `created_at`, which caused
 * `ORDER BY created_at` to fail with a hard Postgres error ("column
 * purchases.created_at does not exist") that was then silently swallowed
 * by callers not checking `error`, making real purchases look like none
 * existed. Fixed throughout — always read `purchased_at` off a purchase row.
 *
 * AI Learn Hub sells one-time course purchases via Stripe Checkout — there
 * is no subscription table, so several fields are honestly constant rather
 * than computed: billing_period is always 'one_time' (nothing recurs),
 * amount_due is always "0.00" (a completed one-time purchase never leaves
 * a balance), and next_renewal_at/current_period_end are always null.
 * payment_method_type assumes 'card' (the only method Stripe Checkout is
 * configured for here) once at least one completed purchase exists.
 *
 * `purchases` here is the user's FULL purchase history (any status), newest
 * first — the addendum's `items` list needs refunded/pending ones too, not
 * just completed ones, so the caller must not pre-filter by status. Pass
 * an empty array for a guest (v4.2 addendum §4) — they have none by
 * definition, and this still returns a valid, consistently-shaped summary.
 */
export function toNexusBillingSummary(
  userId: string,
  purchases: any[],
  courseMap: Record<string, string>
) {
  const completed = purchases.filter((p) => p.status === 'completed')
  const latest = completed[0] ?? purchases[0] // prefer a completed purchase's currency, else whatever exists

  const totalPaidCents = completed.reduce((sum, p) => sum + (p.amount_paid ?? 0), 0)

  return {
    user_id: userId,
    plan: describePlan(completed, courseMap),
    plan_status: completed.length > 0 ? 'active' : 'none',
    billing_period: 'one_time',
    next_renewal_at: null,
    current_period_end: null,
    amount_due: '0.00',
    currency: (latest?.currency ?? 'usd').toUpperCase(),
    payment_method_type: completed.length > 0 ? 'card' : 'none',
    billing_admin_url: `${process.env.NEXT_PUBLIC_SITE_URL}/admin/purchases?q=${encodeURIComponent(userId)}`,
    // v4.1 addendum §3 — per-course breakdown, since this app sells per
    // course rather than a single recurring plan.
    items: purchases.map((p) => ({
      name: courseMap[p.course_id] ?? 'Course',
      type: 'course',
      status: ITEM_STATUS_FROM_PURCHASE[p.status] ?? 'pending',
      price: ((p.amount_paid ?? 0) / 100).toFixed(2),
      currency: (p.currency ?? 'usd').toUpperCase(),
      period: 'one_time',
      purchased_at: p.purchased_at,
      expires_at: null, // course access never expires once purchased
    })),
    last_payment_at: completed[0]?.purchased_at ?? null,
    total_paid: (totalPaidCents / 100).toFixed(2),
  }
}

const PURCHASE_STATUS_TO_EVENT: Record<string, { type: string; status: string }> = {
  completed: { type: 'payment_succeeded', status: 'paid' },
  refunded: { type: 'refunded', status: 'refunded' },
  failed: { type: 'payment_failed', status: 'failed' },
}

/**
 * Billing event (spec v4 §4, new; v4.1 addendum §4 adds item_name,
 * item_type, payment_method_type, document_number, receipt_status,
 * receipt_sent_at, invoice_sent_at, sent_to) — one per row in `purchases`.
 *
 * receipt_status is honestly 'not_applicable' here: this app's own backend
 * never sends a receipt or invoice email for a purchase (confirmed by
 * reading app/api/stripe/webhook/route.ts — it only emails a one-time
 * account-setup link for brand-new auto-created accounts). If Stripe's own
 * built-in checkout receipts are enabled in the Stripe Dashboard, those are
 * sent directly by Stripe and this app has no visibility into whether they
 * succeeded, so 'not_applicable' is the accurate answer rather than a guess.
 */
export function toNexusBillingEvent(purchase: any, courseMap: Record<string, string>) {
  const mapped = PURCHASE_STATUS_TO_EVENT[purchase.status] ?? { type: 'invoice_created', status: 'open' }
  const courseTitle = courseMap[purchase.course_id] ?? 'Course'

  return {
    id: purchase.id,
    type: mapped.type,
    occurred_at: purchase.purchased_at,
    amount: ((purchase.amount_paid ?? 0) / 100).toFixed(2), // Stripe amounts are stored in cents
    currency: (purchase.currency ?? 'usd').toUpperCase(),
    status: mapped.status,
    invoice_number: null, // no separate invoice numbering exists today
    description: `${courseTitle} purchase`,
    failure_reason: purchase.status === 'failed' ? 'other' : null,
    // v4.1 addendum §4
    item_name: courseTitle,
    item_type: 'course',
    payment_method_type: 'card', // the only method Stripe Checkout is configured for here
    document_number: null, // no receipt numbering distinct from invoice_number
    receipt_status: 'not_applicable',
    receipt_sent_at: null,
    invoice_sent_at: null,
    sent_to: null,
  }
}

/**
 * Activity event (spec v4 §4, new). Unlike the mappers above, there's no
 * single source table for "activity" — a route composes events from
 * several sources (signup, sign-in, purchases, quiz/progress, or just
 * ticket history for a guest). This function just normalizes whatever the
 * caller built so every event has the exact required shape and no
 * required field is ever missing.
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