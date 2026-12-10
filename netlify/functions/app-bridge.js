import { getStore } from '@netlify/blobs'

// 직원 앱(대신치워주는남자)이 정기 현장 목록과 "청소 범위"를 읽어 가는 통로입니다. (주소: /api/app-bridge)
// 환경변수 BRIDGE_KEY(앱 사이트와 같은 값)를 알고 있는 쪽만 읽을 수 있고, 읽기만 가능합니다.
const KEY = process.env.BRIDGE_KEY

export default async (req) => {
  if (!KEY || req.headers.get('x-bridge-key') !== KEY) {
    return Response.json({ error: 'unauthorized' }, { status: 401 })
  }
  if (req.method !== 'GET') return new Response('Method Not Allowed', { status: 405 })
  try {
    const store = getStore({ name: 'regular-ops', consistency: 'strong' })
    const raw = await store.get('sites', { type: 'json' }).catch(() => null)
    const sites = Array.isArray(raw) ? raw : []
    const url = new URL(req.url)
    const action = url.searchParams.get('action')
    if (action === 'sites') {
      return Response.json({
        sites: sites.filter((s) => s.active !== false).map((s) => ({ id: s.id, name: s.name }))
      })
    }
    if (action === 'scope') {
      const s = sites.find((x) => x.id === url.searchParams.get('site'))
      if (!s) return Response.json({ error: 'site not found' }, { status: 404 })
      return Response.json({
        id: s.id,
        name: s.name,
        scope: (s.scope || []).map((z) => ({
          zone: z.zone || '',
          note: z.note || '',
          items: (z.items || []).map((i) => ({ task: i.task || '', freq: i.freq || '' }))
        }))
      })
    }
    return Response.json({ error: 'unknown action' }, { status: 400 })
  } catch (err) {
    return Response.json({ error: 'bridge error', detail: String(err) }, { status: 500 })
  }
}

export const config = { path: '/api/app-bridge' }
