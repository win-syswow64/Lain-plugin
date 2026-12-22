import { keyOf, isAdapter } from './client.js'

// Keep the host's explicit account binding. Some adapters only populate local maps.
export function route (host, list, id) {
  const key = keyOf(host[list], id)
  const owner = host[list]?.get(key)?.uin
  if (owner != null && host[owner]) return [host[owner], key]
  const primary = host[Array.isArray(host.uin) ? host.uin[0] : host.uin]
  if (primary?.[list]?.has(key)) return [primary, key]
  for (const uin of host.adapter || []) {
    const client = host[uin]
    if (!isAdapter(client)) continue
    const local = keyOf(client[list], id)
    if (client[list]?.has(local)) return [client, local]
  }
  if (primary && host[list]?.has(key)) return [primary, key]
  const n = Number(id)
  if (primary && Number.isSafeInteger(n) && String(n) === String(id)) return [primary, n]
  return []
}
