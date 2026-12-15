// lib/supabase/admin.ts
// Uses raw fetch with service role key to bypass RLS.
// Avoids createClient to prevent version compatibility issues.
// ONLY call after auth + purchase are already verified.
//
// Every error path below now includes the response BODY, not just the
// HTTP status code — a bare "HTTP 400" tells you nothing about what
// actually went wrong (a bad column, a malformed filter, a constraint).
// Several routes were silently swallowing these errors anyway (only
// destructuring `data`, discarding `error`), which is exactly how a real
// database problem can masquerade as "no data found." Fixing it here, at
// the source, means every caller gets a real error message to act on.

const getConfig = () => ({
  url: process.env.NEXT_PUBLIC_SUPABASE_URL ?? '',
  key: (process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY) ?? '',
})

async function errorFromResponse(res: Response): Promise<Error> {
  let body = ''
  try {
    body = await res.text()
  } catch {
    // ignore — body wasn't readable, we'll just report the status
  }
  return new Error(body ? `HTTP ${res.status}: ${body}` : `HTTP ${res.status}`)
}

/** GET a single row (mimics .select().single()) */
export async function adminFetch(
  table: string,
  queryParams: string
): Promise<{ data: any; error: Error | null }> {
  const { url, key } = getConfig()
  if (!url || !key) return { data: null, error: new Error('Missing Supabase config') }

  try {
    const res = await fetch(`${url}/rest/v1/${table}?${queryParams}`, {
      headers: {
        apikey: key,
        Authorization: `Bearer ${key}`,
        'Content-Type': 'application/json',
      },
      cache: 'no-store',
    })
    if (!res.ok) return { data: null, error: await errorFromResponse(res) }
    const rows = await res.json()
    const data = Array.isArray(rows) ? (rows[0] ?? null) : rows
    return { data, error: null }
  } catch (err: any) {
    return { data: null, error: err }
  }
}

/** Fetch a single auth user by id via Supabase Auth Admin API (service role only) */
export async function adminFetchUserById(userId: string): Promise<{ data: any; error: Error | null }> {
  const { url, key } = getConfig()
  if (!url || !key) return { data: null, error: new Error('Missing Supabase config') }

  try {
    const res = await fetch(`${url}/auth/v1/admin/users/${userId}`, {
      headers: {
        apikey: key,
        Authorization: `Bearer ${key}`,
        'Content-Type': 'application/json',
      },
      cache: 'no-store',
    })
    if (res.status === 404) return { data: null, error: null }
    if (!res.ok) return { data: null, error: await errorFromResponse(res) }
    const json = await res.json()
    return { data: json, error: null }
  } catch (err: any) {
    return { data: null, error: err }
  }
}

/** Fetch all auth users via Supabase Auth Admin API (service role only) */
export async function adminFetchUsers(): Promise<{ data: any[]; error: Error | null }> {
  const { url, key } = getConfig()
  if (!url || !key) return { data: [], error: new Error('Missing Supabase config') }

  try {
    const res = await fetch(`${url}/auth/v1/admin/users?per_page=1000`, {
      headers: {
        apikey: key,
        Authorization: `Bearer ${key}`,
        'Content-Type': 'application/json',
      },
      cache: 'no-store',
    })
    if (!res.ok) return { data: [], error: await errorFromResponse(res) }
    const json = await res.json()
    return { data: json.users ?? [], error: null }
  } catch (err: any) {
    return { data: [], error: err }
  }
}

/** GET all rows matching query (no .single() — returns full array) */
export async function adminFetchAll(
  table: string,
  queryParams: string
): Promise<{ data: any[]; error: Error | null }> {
  const { url, key } = getConfig()
  if (!url || !key) return { data: [], error: new Error('Missing Supabase config') }

  try {
    const res = await fetch(`${url}/rest/v1/${table}?${queryParams}`, {
      headers: {
        apikey: key,
        Authorization: `Bearer ${key}`,
        'Content-Type': 'application/json',
      },
      cache: 'no-store',
    })
    if (!res.ok) return { data: [], error: await errorFromResponse(res) }
    const rows = await res.json()
    return { data: Array.isArray(rows) ? rows : [], error: null }
  } catch (err: any) {
    return { data: [], error: err }
  }
}

/** DELETE a user from Supabase Auth (service role only) */
export async function adminDeleteUser(userId: string): Promise<{ error: Error | null }> {
  const { url, key } = getConfig()
  if (!url || !key) return { error: new Error('Missing Supabase config') }
  try {
    const res = await fetch(`${url}/auth/v1/admin/users/${userId}`, {
      method: 'DELETE',
      headers: { apikey: key, Authorization: `Bearer ${key}` },
    })
    if (!res.ok) return { error: await errorFromResponse(res) }
    return { error: null }
  } catch (err: any) {
    return { error: err }
  }
}

/** CREATE a new user via Supabase Auth Admin API (service role only) */
export async function adminCreateUser(
  email: string,
  password: string,
  fullName?: string
): Promise<{ data: any; error: Error | null }> {
  const { url, key } = getConfig()
  if (!url || !key) return { data: null, error: new Error('Missing Supabase config') }
  try {
    const res = await fetch(`${url}/auth/v1/admin/users`, {
      method: 'POST',
      headers: {
        apikey: key,
        Authorization: `Bearer ${key}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        email,
        password,
        email_confirm: true,
        user_metadata: fullName ? { full_name: fullName } : {},
      }),
    })
    const json = await res.json()
    if (!res.ok) return { data: null, error: new Error(json.message ?? `HTTP ${res.status}`) }
    return { data: json, error: null }
  } catch (err: any) {
    return { data: null, error: err }
  }
}

/** DELETE rows from a table matching a query string (e.g. "email=eq.foo@bar.com") */
export async function adminDeleteRow(
  table: string,
  queryParams: string
): Promise<{ error: Error | null }> {
  const { url, key } = getConfig()
  if (!url || !key) return { error: new Error('Missing Supabase config') }
  try {
    const res = await fetch(`${url}/rest/v1/${table}?${queryParams}`, {
      method: 'DELETE',
      headers: {
        apikey: key,
        Authorization: `Bearer ${key}`,
        'Content-Type': 'application/json',
      },
    })
    if (!res.ok) {
      const errBody = await res.text()
      return { error: new Error(`HTTP ${res.status}: ${errBody}`) }
    }
    return { error: null }
  } catch (err: any) {
    return { error: err }
  }
}

/** INSERT a new row and return it (mimics .insert().select().single()) */
export async function adminInsert(
  table: string,
  body: Record<string, any>
): Promise<{ data: any; error: Error | null }> {
  const { url, key } = getConfig()
  if (!url || !key) return { data: null, error: new Error('Missing Supabase config') }

  try {
    const res = await fetch(`${url}/rest/v1/${table}`, {
      method: 'POST',
      headers: {
        apikey: key,
        Authorization: `Bearer ${key}`,
        'Content-Type': 'application/json',
        Prefer: 'return=representation',
      },
      body: JSON.stringify(body),
      cache: 'no-store',
    })
    if (!res.ok) {
      const errBody = await res.text()
      return { data: null, error: new Error(`HTTP ${res.status}: ${errBody}`) }
    }
    const rows = await res.json()
    const data = Array.isArray(rows) ? (rows[0] ?? null) : rows
    return { data, error: null }
  } catch (err: any) {
    return { data: null, error: err }
  }
}

/** UPSERT a row and return it (mimics .upsert().select().single()) */
export async function adminUpsert(
  table: string,
  body: Record<string, any>,
  onConflict: string
): Promise<{ data: any; error: Error | null }> {
  const { url, key } = getConfig()
  if (!url || !key) return { data: null, error: new Error('Missing Supabase config') }

  try {
    const res = await fetch(
      `${url}/rest/v1/${table}?on_conflict=${onConflict}`,
      {
        method: 'POST',
        headers: {
          apikey: key,
          Authorization: `Bearer ${key}`,
          'Content-Type': 'application/json',
          Prefer: 'return=representation,resolution=merge-duplicates',
        },
        body: JSON.stringify(body),
        cache: 'no-store',
      }
    )
    if (!res.ok) {
      const errBody = await res.text()
      return { data: null, error: new Error(`HTTP ${res.status}: ${errBody}`) }
    }
    const rows = await res.json()
    const data = Array.isArray(rows) ? (rows[0] ?? null) : rows
    return { data, error: null }
  } catch (err: any) {
    return { data: null, error: err }
  }
}