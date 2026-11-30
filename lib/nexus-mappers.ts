// lib/nexus-mappers.ts
//
// Converts between our internal DB shapes (support_tickets, ticket_messages,
// Supabase auth users) and the wire shapes defined in the Application Nexus
// integration spec (§4 — Ticket, Message, User objects).

export type NexusTicketStatus = 'open' | 'pending' | 'resolved' | 'closed'

const STATUS_TO_NEXUS: Record<string, NexusTicketStatus> = {
  open: 'open',
  replied: 'pending', // our internal "replied" (staff replied, awaiting user) maps to spec's "pending"
  resolved: 'resolved',
  closed: 'closed',
}

const STATUS_FROM_NEXUS: Record<NexusTicketStatus, string> = {
  open: 'open',
  pending: 'replied',
  resolved: 'resolved',
  closed: 'closed',
}

export function ticketStatusToNexus(internalStatus: string): NexusTicketStatus {
  return STATUS_TO_NEXUS[internalStatus] ?? 'open'
}

export function ticketStatusFromNexus(nexusStatus: string): string {
  return STATUS_FROM_NEXUS[nexusStatus as NexusTicketStatus] ?? nexusStatus
}

export function toNexusTicket(row: any) {
  return {
    id: row.id,
    ticket_number: row.ticket_number,
    subject: row.subject,
    status: ticketStatusToNexus(row.status),
    priority: row.priority ?? 'normal',
    channel: row.channel ?? 'email',
    assignee: row.assignee ?? null,
    requester: {
      name: row.name,
      email: row.email,
      user_id: row.user_id ?? null,
    },
    created_at: row.created_at,
    updated_at: row.updated_at,
  }
}

export function toNexusMessage(row: any) {
  return {
    id: row.id,
    ticket_id: row.ticket_id,
    type: row.type ?? (row.direction === 'inbound' ? 'reply' : 'reply'),
    direction: row.direction,
    sender_name: row.sender_name,
    sender_email: row.sender_email,
    body: row.body,
    attachments: row.attachments ?? [],
    created_at: row.created_at,
  }
}

export function toNexusUser(authUser: any, extra?: { purchases?: any[]; courses?: any[] }) {
  return {
    id: authUser.id,
    email: authUser.email,
    name: authUser.user_metadata?.full_name ?? authUser.user_metadata?.name ?? null,
    created_at: authUser.created_at,
    last_sign_in_at: authUser.last_sign_in_at ?? null,
    purchases: extra?.purchases ?? [],
    courses: extra?.courses ?? [],
  }
}

export function nexusPaginate<T>(items: T[], page: number, perPage: number) {
  const start = (page - 1) * perPage
  const paged = items.slice(start, start + perPage)
  return {
    data: paged,
    pagination: {
      page,
      per_page: perPage,
      total: items.length,
      total_pages: Math.max(1, Math.ceil(items.length / perPage)),
    },
  }
}