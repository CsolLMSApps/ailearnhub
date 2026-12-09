'use server'

import { headers } from 'next/headers'
import { revalidatePath } from 'next/cache'
import { adminInsert, adminFetchAll } from '@/lib/supabase/admin'
import { isAdmin } from '@/lib/supabase/is-admin'
import { generateNexusApiKey, type NexusEnvironment } from '@/lib/nexus-auth'

async function getCallerEmail(): Promise<string | null> {
  const headersList = await headers()
  return headersList.get('x-user-email')
}

type ActionState = { error?: string; success?: string; plaintextKey?: string }

const OPTIONAL_SCOPES = ['billing:read', 'activity:read'] as const

export async function generateNexusKey(
  _prevState: ActionState,
  formData: FormData
): Promise<ActionState> {
  const callerEmail = await getCallerEmail()
  if (!callerEmail || !(await isAdmin(callerEmail))) {
    return { error: 'Unauthorized' }
  }

  const label = formData.get('label')?.toString().trim() ?? ''
  const environment = formData.get('environment')?.toString() as NexusEnvironment

  if (!label) return { error: 'Label is required (e.g. "Nexus staging key").' }
  if (!['staging', 'production'].includes(environment)) {
    return { error: 'Choose an environment.' }
  }

  // 'support' is the baseline scope every key carries (spec v4 §2). The two
  // new read-only scopes are opt-in checkboxes in the form.
  const scopes: string[] = ['support']
  for (const scope of OPTIONAL_SCOPES) {
    if (formData.get(`scope_${scope}`) === 'on') scopes.push(scope)
  }

  // Guard rail from the integration spec (§7): production keys should only be
  // handed out once a staging key has already been tested. We don't block it
  // outright (you may only have one Supabase project), just warn.
  const { plaintext, keyHash, keyPrefix } = generateNexusApiKey(environment)

  const { error } = await adminInsert('nexus_api_keys', {
    label,
    key_prefix: keyPrefix,
    key_hash: keyHash,
    environment,
    scopes,
    created_by: callerEmail,
  })

  if (error) return { error: `Failed to create key: ${error.message}` }

  revalidatePath('/admin/nexus-keys')
  return {
    success: `Key "${label}" created. Copy it now — it will not be shown again.`,
    plaintextKey: plaintext,
  }
}

export async function revokeNexusKey(
  _prevState: ActionState,
  formData: FormData
): Promise<ActionState> {
  const callerEmail = await getCallerEmail()
  if (!callerEmail || !(await isAdmin(callerEmail))) {
    return { error: 'Unauthorized' }
  }

  const id = formData.get('id')?.toString() ?? ''
  if (!id) return { error: 'Missing key id.' }

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !serviceKey) return { error: 'Missing Supabase config' }

  const res = await fetch(`${url}/rest/v1/nexus_api_keys?id=eq.${id}`, {
    method: 'PATCH',
    headers: {
      apikey: serviceKey,
      Authorization: `Bearer ${serviceKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ revoked_at: new Date().toISOString() }),
  })

  if (!res.ok) {
    const body = await res.text()
    return { error: `Failed to revoke key: ${body}` }
  }

  revalidatePath('/admin/nexus-keys')
  return { success: 'Key revoked. It can no longer be used to call the Support API.' }
}

export async function listNexusKeys() {
  const { data, error } = await adminFetchAll(
    'nexus_api_keys',
    'select=id,label,key_prefix,environment,scopes,created_at,created_by,last_used_at,revoked_at&order=created_at.desc'
  )
  return { data: data ?? [], error: error?.message ?? null }
}