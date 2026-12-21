// 라이브 유입 — POST /api/live-inflow { kind, product_id, minutes }  (관리자 상품 대시보드)
// 상품 상세 페이지 접속(페이지뷰)을 1분 단위로, 매체별로 돌려준다. 같은 사람이 다시 들어와도 접속마다 센다.
// 원본은 Umami(읽기 전용 공유 링크). DB 는 관리자 확인에만 쓰고 아무것도 쓰지 않는다.

export const config = { runtime: 'edge' }

const env = (globalThis as unknown as { process: { env: Record<string, string | undefined> } }).process.env
const SUPABASE_URL = env.SUPABASE_URL || env.VITE_SUPABASE_URL || ''
const SUPABASE_ANON_KEY = env.SUPABASE_ANON_KEY || env.VITE_SUPABASE_ANON_KEY || ''
const UMAMI = 'https://umami-ama.vercel.app'
const UMAMI_SHARE_ID = env.UMAMI_SHARE_ID || 'LuxmmqXDx2i6kFBo'
const MAX_SOURCES = 4

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } })

/** 분 시작 시각(ms) → Umami 가 주는 한국 시간 글자 "YYYY-MM-DD HH:mm:00" */
const kstKey = (t: number) => new Date(t + 9 * 3600 * 1000).toISOString().slice(0, 16).replace('T', ' ') + ':00'

export default async function handler(request: Request): Promise<Response> {
  if (request.method !== 'POST') return json({ error: 'POST only' }, 405)
  const userToken = (request.headers.get('authorization') || '').replace(/^Bearer\s+/i, '')
  if (!userToken) return json({ error: '로그인이 필요합니다.' }, 401)
  const adminRes = await fetch(`${SUPABASE_URL}/rest/v1/rpc/is_admin`, {
    method: 'POST', body: '{}',
    headers: { apikey: SUPABASE_ANON_KEY, authorization: `Bearer ${userToken}`, 'content-type': 'application/json' },
  })
  if (!adminRes.ok || (await adminRes.json()) !== true) return json({ error: '관리자만 사용할 수 있습니다.' }, 403)

  let body: { kind?: string; product_id?: number; minutes?: number }
  try { body = await request.json() } catch { return json({ error: '잘못된 요청' }, 400) }
  const kind = body.kind === 'ebook' ? 'ebook' : body.kind === 'course' ? 'course' : null
  const productId = Number(body.product_id)
  if (!kind || !Number.isInteger(productId)) return json({ error: '상품 정보가 없습니다.' }, 400)
  const minutes = Math.min(180, Math.max(30, Number(body.minutes) || 60))

  try {
    const share = (await (await fetch(`${UMAMI}/api/share/${UMAMI_SHARE_ID}`)).json()) as { websiteId?: string; token?: string }
    if (!share.websiteId || !share.token) throw new Error('Umami 공유 링크를 읽지 못했습니다.')
    const H = { 'x-umami-share-token': share.token }
    const base = `${UMAMI}/api/websites/${share.websiteId}`
    const now = Date.now()
    const start = Math.floor(now / 60000) * 60000 - (minutes - 1) * 60000
    const range = `startAt=${start}&endAt=${now}&path=${encodeURIComponent(`/${kind}/${productId}`)}`
    const series = async (extra = '') => {
      const res = await fetch(`${base}/pageviews?${range}&unit=minute&timezone=Asia%2FSeoul${extra}`, { headers: H })
      if (!res.ok) throw new Error(`Umami 조회 실패 (HTTP ${res.status})`)
      const d = (await res.json()) as { pageviews?: { x: string; y: number }[] }
      return new Map((d.pageviews ?? []).map((p) => [p.x, Number(p.y) || 0]))
    }

    // 이 시간대에 들어온 주소에서 utm_source 를 모아 많이 들어온 매체부터
    const [total, queries] = await Promise.all([
      series(),
      fetch(`${base}/metrics?${range}&type=query&limit=500`, { headers: H }).then((r) => (r.ok ? r.json() : [])) as Promise<{ x: string; y: number }[]>,
    ])
    const bySource = new Map<string, number>()
    for (const q of Array.isArray(queries) ? queries : []) {
      const src = new URLSearchParams(q.x || '').get('utm_source')
      if (src && /^[\w.-]{1,40}$/.test(src)) bySource.set(src, (bySource.get(src) ?? 0) + (Number(q.y) || 0))
    }
    const sources = [...bySource.entries()].sort((a, b) => b[1] - a[1]).slice(0, MAX_SOURCES).map(([s]) => s)
    const perSource = await Promise.all(sources.map((s) => series(`&query=${encodeURIComponent(`c.utm_source=${s}`)}`)))

    // 분마다 [전체, 매체1, 매체2, …] — 매체 합이 전체를 넘지 않게 맞춘다(나머지는 화면에서 '직접·기타')
    const rows: number[][] = []
    for (let i = 0; i < minutes; i++) {
      const key = kstKey(start + i * 60000)
      const t = total.get(key) ?? 0
      let left = t
      const parts = perSource.map((m) => { const v = Math.min(left, m.get(key) ?? 0); left -= v; return v })
      rows.push([t, ...parts])
    }
    return json({ start, now, sources, rows })
  } catch (e) {
    return json({ error: (e as Error).message }, 502)
  }
}
