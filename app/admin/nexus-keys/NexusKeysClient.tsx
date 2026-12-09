'use client'

import { useActionState, useEffect, useRef, useState } from 'react'
import { generateNexusKey, revokeNexusKey } from '@/app/actions/nexus-keys'

interface NexusKey {
  id: string
  label: string
  key_prefix: string
  environment: 'staging' | 'production'
  scopes: string[]
  created_at: string
  created_by: string | null
  last_used_at: string | null
  revoked_at: string | null
}

interface Props {
  keys: NexusKey[]
  fetchError: string | null
}

const initialState = { error: undefined, success: undefined, plaintextKey: undefined }

const SCOPE_LABELS: Record<string, string> = {
  support: 'Support',
  'billing:read': 'Billing (read-only)',
  'activity:read': 'Activity (read-only)',
}

const SCOPE_BADGE_CLASSES: Record<string, string> = {
  support: 'bg-gray-100 text-gray-700',
  'billing:read': 'bg-purple-100 text-purple-700',
  'activity:read': 'bg-teal-100 text-teal-700',
}

export default function NexusKeysClient({ keys, fetchError }: Props) {
  const [genState, genAction, genPending] = useActionState(generateNexusKey, initialState)
  const [revokeState, revokeAction, revokePending] = useActionState(revokeNexusKey, initialState)
  const [copied, setCopied] = useState(false)

  const formRef = useRef<HTMLFormElement>(null)

  useEffect(() => {
    if (genState.success && !genState.plaintextKey) {
      formRef.current?.reset()
    }
  }, [genState.success, genState.plaintextKey])

  const formatDate = (iso: string | null) =>
    iso
      ? new Date(iso).toLocaleString('en-GB', {
          day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit',
        })
      : '—'

  const copyKey = () => {
    if (!genState.plaintextKey) return
    navigator.clipboard.writeText(genState.plaintextKey)
    setCopied(true)
    setTimeout(() => setCopied(false), 2000)
  }

  const hasStagingKey = keys.some((k) => k.environment === 'staging' && !k.revoked_at)

  return (
    <div className="space-y-8">
      {/* Page header */}
      <div>
        <h1 className="text-2xl font-bold text-gray-900">Application Nexus — API Keys</h1>
        <p className="text-sm text-gray-500 mt-1">
          Keys used by Shiro Technologies' Application Nexus to call ailearnhub.io's
          Support API (tickets, messages, user lookups, and optionally read-only
          billing/activity data). Every key always carries the base <code>support</code>{' '}
          scope — these cannot be used to access anything else in the admin panel.
        </p>
      </div>

      {/* ── One-time plaintext key reveal ──────────────────────────── */}
      {genState.plaintextKey && (
        <div className="bg-amber-50 border-2 border-amber-300 rounded-xl p-6">
          <p className="font-semibold text-amber-900 mb-2">
            🔑 Copy this key now — it will not be shown again
          </p>
          <div className="flex items-stretch gap-2">
            <code className="flex-1 bg-white border border-amber-300 rounded-lg px-4 py-3 text-sm font-mono break-all select-all">
              {genState.plaintextKey}
            </code>
            <button
              onClick={copyKey}
              className="px-4 py-2 bg-amber-600 text-white text-sm font-semibold rounded-lg hover:bg-amber-700 transition-colors whitespace-nowrap"
            >
              {copied ? '✅ Copied' : '📋 Copy'}
            </button>
          </div>
          <p className="text-xs text-amber-700 mt-3">
            Share this with the Nexus team via a password manager or secrets tool only —
            never over email or chat. Send it as: <code>Authorization: Bearer &lt;key&gt;</code>
          </p>
        </div>
      )}

      {/* ── Generate New Key ──────────────────────────────────────── */}
      <div className="bg-white rounded-xl border border-gray-200 shadow-sm p-6">
        <h2 className="text-lg font-semibold text-gray-800 mb-1">Generate a new key</h2>
        <p className="text-sm text-gray-500 mb-4">
          One key per environment. Mint a <strong>staging</strong> key first and have the
          Nexus team test with it before generating a production key.
        </p>

        <form ref={formRef} action={genAction} className="space-y-4">
          <div className="flex flex-wrap gap-3 items-start">
            <div className="flex-1 min-w-[220px]">
              <input
                type="text"
                name="label"
                placeholder='Label, e.g. "Nexus staging key"'
                required
                className="w-full px-4 py-2.5 border border-gray-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-[#FF6F00] focus:border-transparent placeholder-gray-400"
              />
            </div>
            <select
              name="environment"
              required
              defaultValue=""
              className="px-4 py-2.5 border border-gray-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-[#FF6F00] focus:border-transparent"
            >
              <option value="" disabled>Environment…</option>
              <option value="staging">Staging</option>
              <option value="production">Production</option>
            </select>
            <button
              type="submit"
              disabled={genPending}
              className="px-5 py-2.5 bg-[#FF6F00] text-white text-sm font-semibold rounded-lg hover:bg-[#e65c00] disabled:opacity-50 disabled:cursor-not-allowed transition-colors whitespace-nowrap"
            >
              {genPending ? 'Generating…' : '+ Generate Key'}
            </button>
          </div>

          <div>
            <p className="text-xs font-medium text-gray-500 mb-2">
              Additional scopes (every key always includes <code>support</code>):
            </p>
            <div className="flex flex-wrap gap-4">
              <label className="flex items-center gap-2 text-sm text-gray-700">
                <input type="checkbox" name="scope_billing:read" className="rounded border-gray-300" />
                Billing (read-only)
              </label>
              <label className="flex items-center gap-2 text-sm text-gray-700">
                <input type="checkbox" name="scope_activity:read" className="rounded border-gray-300" />
                Activity (read-only)
              </label>
            </div>
          </div>
        </form>

        {!hasStagingKey && (
          <p className="mt-3 text-xs text-blue-700 bg-blue-50 border border-blue-200 rounded-lg px-4 py-2.5">
            ℹ️ No active staging key yet — generate one first and have the Nexus team confirm
            it works before creating a production key (per the integration spec).
          </p>
        )}

        {genState.error && (
          <p className="mt-3 text-sm text-red-700 bg-red-50 border border-red-200 rounded-lg px-4 py-2.5">
            ❌ {genState.error}
          </p>
        )}
      </div>

      {/* ── Revoke feedback ────────────────────────────────────────── */}
      {revokeState.success && (
        <p className="text-sm text-green-700 bg-green-50 border border-green-200 rounded-lg px-4 py-2.5">
          ✅ {revokeState.success}
        </p>
      )}
      {revokeState.error && (
        <p className="text-sm text-red-700 bg-red-50 border border-red-200 rounded-lg px-4 py-2.5">
          ❌ {revokeState.error}
        </p>
      )}

      {/* ── Existing Keys ──────────────────────────────────────────── */}
      <div className="bg-white rounded-xl border border-gray-200 shadow-sm overflow-hidden">
        <div className="px-3 py-3 border-b border-gray-100">
          <h2 className="text-lg font-semibold text-gray-800">
            Issued Keys
            <span className="ml-2 text-sm font-normal text-gray-400">({keys.length} total)</span>
          </h2>
        </div>

        {fetchError && (
          <div className="px-6 py-4 text-sm text-amber-700 bg-amber-50">
            ⚠️ Could not load keys: {fetchError}. Make sure the migration has been run in Supabase.
          </div>
        )}

        <div className="overflow-x-auto"><table className="w-full text-sm">
          <thead className="bg-gray-50 text-xs uppercase tracking-wide text-gray-500">
            <tr>
              <th className="px-3 py-3 text-left">Label</th>
              <th className="px-3 py-3 text-left">Key prefix</th>
              <th className="px-3 py-3 text-left">Environment</th>
              <th className="px-3 py-3 text-left">Scopes</th>
              <th className="px-3 py-3 text-left">Created</th>
              <th className="px-3 py-3 text-left">Last used</th>
              <th className="px-3 py-3 text-left">Status</th>
              <th className="px-3 py-3 text-right">Action</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100">
            {keys.map((key) => (
              <tr key={key.id} className="hover:bg-gray-50 transition-colors">
                <td className="px-3 py-3 font-medium text-gray-900">{key.label}</td>
                <td className="px-3 py-3 font-mono text-xs text-gray-500">{key.key_prefix}…</td>
                <td className="px-3 py-3">
                  <span
                    className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium ${
                      key.environment === 'production'
                        ? 'bg-red-100 text-red-800'
                        : 'bg-blue-100 text-blue-800'
                    }`}
                  >
                    {key.environment === 'production' ? '🔴 Production' : '🧪 Staging'}
                  </span>
                </td>
                <td className="px-3 py-3">
                  <div className="flex flex-wrap gap-1">
                    {(key.scopes ?? []).map((scope) => (
                      <span
                        key={scope}
                        className={`inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium ${
                          SCOPE_BADGE_CLASSES[scope] ?? 'bg-gray-100 text-gray-700'
                        }`}
                      >
                        {SCOPE_LABELS[scope] ?? scope}
                      </span>
                    ))}
                  </div>
                </td>
                <td className="px-3 py-3 text-gray-500">{formatDate(key.created_at)}</td>
                <td className="px-3 py-3 text-gray-500">{formatDate(key.last_used_at)}</td>
                <td className="px-3 py-3">
                  {key.revoked_at ? (
                    <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium bg-gray-100 text-gray-500">
                      Revoked
                    </span>
                  ) : (
                    <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium bg-green-100 text-green-800">
                      Active
                    </span>
                  )}
                </td>
                <td className="px-3 py-3 text-right">
                  {!key.revoked_at && (
                    <form action={revokeAction}>
                      <input type="hidden" name="id" value={key.id} />
                      <button
                        type="submit"
                        disabled={revokePending}
                        className="text-red-600 hover:text-red-800 text-xs font-medium disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
                        onClick={(e) => {
                          if (!confirm(`Revoke "${key.label}"? The Nexus team will immediately lose access with this key.`)) {
                            e.preventDefault()
                          }
                        }}
                      >
                        {revokePending ? 'Revoking…' : 'Revoke'}
                      </button>
                    </form>
                  )}
                </td>
              </tr>
            ))}

            {keys.length === 0 && !fetchError && (
              <tr>
                <td colSpan={8} className="px-3 py-8 text-center text-gray-400 text-sm">
                  No keys generated yet. Use the form above to create a staging key.
                </td>
              </tr>
            )}
          </tbody>
        </table></div>
      </div>

      {/* ── How it works note ─────────────────────────────────────── */}
      <div className="bg-blue-50 border border-blue-200 rounded-xl p-5 text-sm text-blue-800">
        <p className="font-semibold mb-1">ℹ️ How this works</p>
        <ul className="list-disc list-inside space-y-1 text-blue-700">
          <li>The plaintext key is shown <strong>once</strong>, right after you generate it — only a hash is stored, so it can't be retrieved later.</li>
          <li>Revoking a key takes effect immediately on the next API call made with it.</li>
          <li>Every call made with a key is logged (endpoint, timestamp, and the support person's id from the <code>X-Nexus-Agent</code> header) for audit purposes.</li>
          <li>Every key always carries the base <code>support</code> scope. The optional <code>billing:read</code> and <code>activity:read</code> scopes are read-only and can be added when generating the key — they never allow creating, changing or deleting anything.</li>
        </ul>
      </div>
    </div>
  )
}