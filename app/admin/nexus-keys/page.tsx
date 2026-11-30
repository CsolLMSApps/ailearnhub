// app/admin/nexus-keys/page.tsx — Server component: fetches data, renders client UI

import { listNexusKeys } from '@/app/actions/nexus-keys'
import NexusKeysClient from './NexusKeysClient'

export const dynamic = 'force-dynamic'

export default async function NexusKeysPage() {
  const { data: keys, error } = await listNexusKeys()

  return <NexusKeysClient keys={keys} fetchError={error} />
}