import fs from 'node:fs'
import path from 'node:path'

const { CHATWOOT_URL, CHATWOOT_TOKEN, CHATWOOT_ACCOUNT_ID } = process.env
const base = `${CHATWOOT_URL}/api/v1/accounts/${CHATWOOT_ACCOUNT_ID}`

async function api(method, p, body) {
  const r = await fetch(base + p, {
    method,
    headers: { 'Content-Type': 'application/json', 'api-access-token': CHATWOOT_TOKEN },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(20000),
  })
  if (!r.ok) throw new Error(`Chatwoot ${method} ${p} -> ${r.status} ${await r.text()}`)
  return r.status === 204 ? null : r.json()
}

export async function sendMessage(conv, content, isPrivate = false, archivo = null) {
  if (archivo && fs.existsSync(archivo)) {
    const fd = new FormData()
    fd.append('content', content || '')
    fd.append('message_type', 'outgoing')
    fd.append('private', String(Boolean(isPrivate)))
    fd.append('content_attributes', JSON.stringify({ bot: true }))
    const ext = path.extname(archivo).toLowerCase()
    const mime = ext === '.png' ? 'image/png' : ext === '.webp' ? 'image/webp' : 'image/jpeg'
    fd.append('attachments[]', new Blob([fs.readFileSync(archivo)], { type: mime }), path.basename(archivo))
    const r = await fetch(`${base}/conversations/${conv}/messages`, {
      method: 'POST',
      headers: { 'api-access-token': CHATWOOT_TOKEN },
      body: fd,
      signal: AbortSignal.timeout(25000),
    })
    if (!r.ok) throw new Error(`Chatwoot POST /conversations/${conv}/messages (media) -> ${r.status} ${await r.text()}`)
    return r.status === 204 ? null : r.json()
  }
  return api('POST', `/conversations/${conv}/messages`, { content, message_type: 'outgoing', private: isPrivate, content_attributes: { bot: true } })
}
export const setStatus = (conv, status) => api('POST', `/conversations/${conv}/toggle_status`, { status })
// La API reemplaza toda la lista, así que se combina con las etiquetas existentes
export const addLabels = async (conv, labels) => {
  const { payload } = await api('GET', `/conversations/${conv}/labels`)
  return api('POST', `/conversations/${conv}/labels`, { labels: [...new Set([...payload, ...labels])] })
}
export const removeLabels = async (conv, labels) => {
  const rm = new Set(labels)
  const { payload } = await api('GET', `/conversations/${conv}/labels`)
  return api('POST', `/conversations/${conv}/labels`, { labels: payload.filter(l => !rm.has(l)) })
}
export const contacto = async id => (await api('GET', `/contacts/${id}`)).payload
export const buscarContacto = async q => (await api('GET', `/contacts/search?q=${encodeURIComponent(q)}`)).payload
export const conversacionesContacto = async id => (await api('GET', `/contacts/${id}/conversations`)).payload
export const updateContact = (id, data) => api('PUT', `/contacts/${id}`, data)
export const history = async conv => (await api('GET', `/conversations/${conv}/messages`)).payload
export const abiertas = async () => {
  const [p1, p2, p3] = await Promise.all([
    api('GET', '/conversations?status=open&page=1'),
    api('GET', '/conversations?status=open&page=2').catch(() => null),
    api('GET', '/conversations?status=open&page=3').catch(() => null),
  ])
  const vistos = new Set()
  return [...(p1?.data?.payload || []), ...(p2?.data?.payload || []), ...(p3?.data?.payload || [])]
    .filter(c => c?.id && !vistos.has(c.id) && vistos.add(c.id))
}
export const inboxes = async () => (await api('GET', '/inboxes')).payload
export const teams = () => api('GET', '/teams')
export const asignarEquipo = (conv, equipo) => api('POST', `/conversations/${conv}/assignments`, { team_id: equipo })
