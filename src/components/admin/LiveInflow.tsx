import { useCallback, useEffect, useRef, useState } from 'react'
import { supabase } from '../../lib/supabase'

// 통합 대시보드 '라이브 유입' — 상품 상세 접속(페이지뷰)을 1분 단위 막대로. 같은 사람이 다시 들어와도 접속마다 센다.
// 숫자는 /api/live-inflow(Umami 읽기 전용)에서 받고, 메모(세로선)는 이 브라우저에만 저장한다.

interface Data { start: number; now: number; sources: string[]; rows: number[][] }
interface Memo { t: number; text: string }

const SOURCE_LABEL: Record<string, string> = {
  meta: '메타', facebook: '메타', instagram: '메타', ig: '메타', fb: '메타', naver: '네이버', kakao: '카카오', kakaotalk: '카카오',
  google: '구글', youtube: '유튜브', dable: '데이블', taboola: '타불라', tiktok: '틱톡', karrot: '당근', threads: '쓰레드',
}
const COLORS = ['#2563eb', '#f59e0b', '#10b981', '#8b5cf6']
const REST_COLOR = '#9ca3af'
const COL_W = 22
const BAR_H = 150
const POLL_MS = 15000
const hhmm = (t: number) => new Date(t).toLocaleTimeString('ko-KR', { timeZone: 'Asia/Seoul', hour: '2-digit', minute: '2-digit', hour12: false })

export default function LiveInflow({ kind, productId }: { kind: 'course' | 'ebook'; productId: number }) {
  const memoKey = `live-inflow-memos:${kind}:${productId}`
  const [on, setOn] = useState(() => sessionStorage.getItem('live-inflow-on') === '1')
  const [minutes, setMinutes] = useState(60)
  const [data, setData] = useState<Data | null>(null)
  const [error, setError] = useState('')
  const [memos, setMemos] = useState<Memo[]>(() => {
    try { return JSON.parse(localStorage.getItem(memoKey) || '[]') as Memo[] } catch { return [] }
  })
  const [memoText, setMemoText] = useState('')
  const scroller = useRef<HTMLDivElement>(null)
  const stick = useRef(true) // 오른쪽(지금) 끝을 보고 있으면 새 막대가 생길 때 따라간다

  const load = useCallback(async () => {
    try {
      const { data: { session } } = await supabase.auth.getSession()
      const res = await fetch('/api/live-inflow', {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${session?.access_token ?? ''}` },
        body: JSON.stringify({ kind, product_id: productId, minutes }),
      })
      const body = (await res.json()) as Data & { error?: string }
      if (!res.ok || body.error) throw new Error(body.error || `HTTP ${res.status}`)
      setData(body); setError('')
    } catch (e) {
      setError((e as Error).message)
    }
  }, [kind, productId, minutes])

  useEffect(() => {
    if (!on) return
    load()
    const id = window.setInterval(() => { if (!document.hidden) load() }, POLL_MS)
    return () => window.clearInterval(id)
  }, [on, load])

  useEffect(() => {
    const el = scroller.current
    if (el && stick.current) el.scrollLeft = el.scrollWidth
  }, [data])

  const toggle = () => { const v = !on; setOn(v); sessionStorage.setItem('live-inflow-on', v ? '1' : '0') }
  const saveMemos = (list: Memo[]) => { setMemos(list); localStorage.setItem(memoKey, JSON.stringify(list.slice(-50))) }
  const addMemo = () => {
    const text = memoText.trim()
    if (!text) return
    saveMemos([...memos, { t: Date.now(), text }]); setMemoText('')
  }

  const rows = data?.rows ?? []
  const max = Math.max(1, ...rows.map((r) => r[0]))
  const last = rows.length - 1
  const nowCount = last >= 0 ? rows[last][0] : 0
  const prevCount = last >= 1 ? rows[last - 1][0] : 0
  const last5 = rows.slice(-5).reduce((s, r) => s + r[0], 0)
  const total = rows.reduce((s, r) => s + r[0], 0)
  const sources = data?.sources ?? []
  const hasRest = rows.some((r) => r[0] - r.slice(1).reduce((s, v) => s + v, 0) > 0)
  const memoAt = (i: number) => (data ? memos.filter((m) => Math.floor((m.t - data.start) / 60000) === i) : [])

  return (
    <div className="rounded-lg border border-gray-200 p-4 mb-4">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div>
          <p className="text-sm font-bold text-gray-900 flex items-center gap-1.5">
            {on && <span className="inline-block w-2 h-2 rounded-full bg-red-500 animate-pulse" />}
            라이브 유입 <span className="text-xs font-normal text-gray-400">이 페이지 접속을 전부 셉니다(같은 사람 재접속 포함) · 1분 단위 · 15초마다 새로 고침</span>
          </p>
        </div>
        <div className="flex items-center gap-2">
          {on && (
            <select value={minutes} onChange={(e) => { stick.current = true; setMinutes(Number(e.target.value)) }}
              className="text-xs border border-gray-200 rounded-lg py-1.5 px-2 bg-white">
              <option value={60}>최근 1시간</option>
              <option value={120}>최근 2시간</option>
              <option value={180}>최근 3시간</option>
            </select>
          )}
          <button onClick={toggle}
            className={`text-xs font-bold rounded-lg py-1.5 px-3 border cursor-pointer ${on ? 'bg-white text-gray-600 border-gray-200' : 'bg-red-500 text-white border-red-500'}`}>
            {on ? '끄기' : '실시간 보기 켜기'}
          </button>
        </div>
      </div>

      {on && (
        <>
          {error && <p className="text-xs text-red-500 mt-2">불러오지 못했습니다: {error}</p>}
          <div className="grid grid-cols-4 max-md:grid-cols-2 gap-3 mt-3">
            <div className="rounded-lg bg-red-50 p-3">
              <p className="text-xs text-gray-500">지금 1분 접속 <span className="text-gray-400">({last >= 0 && data ? hhmm(data.start + last * 60000) : '-'})</span></p>
              <p className="text-3xl font-bold text-red-600">{nowCount.toLocaleString('ko-KR')}</p>
            </div>
            <div className="rounded-lg bg-gray-50 p-3">
              <p className="text-xs text-gray-500">바로 전 1분</p>
              <p className="text-3xl font-bold text-gray-900">{prevCount.toLocaleString('ko-KR')}</p>
            </div>
            <div className="rounded-lg bg-gray-50 p-3">
              <p className="text-xs text-gray-500">최근 5분 접속</p>
              <p className="text-3xl font-bold text-gray-900">{last5.toLocaleString('ko-KR')}</p>
            </div>
            <div className="rounded-lg bg-gray-50 p-3">
              <p className="text-xs text-gray-500">최근 {minutes / 60}시간 합계</p>
              <p className="text-3xl font-bold text-gray-900">{total.toLocaleString('ko-KR')}</p>
            </div>
          </div>

          <div className="flex items-center gap-3 flex-wrap mt-3 text-xs text-gray-600">
            {sources.map((s, i) => (
              <span key={s} className="inline-flex items-center gap-1"><i className="inline-block w-2.5 h-2.5 rounded-sm" style={{ background: COLORS[i] }} />{SOURCE_LABEL[s.toLowerCase()] ?? s}</span>
            ))}
            {hasRest && <span className="inline-flex items-center gap-1"><i className="inline-block w-2.5 h-2.5 rounded-sm" style={{ background: REST_COLOR }} />직접·기타</span>}
          </div>

          <div ref={scroller} className="overflow-x-auto mt-2"
            onScroll={(e) => { const el = e.currentTarget; stick.current = el.scrollWidth - el.scrollLeft - el.clientWidth < COL_W * 2 }}>
            <div className="flex items-end" style={{ width: rows.length * COL_W, minWidth: '100%', paddingTop: 34 }}>
              {rows.map((r, i) => {
                const t = data!.start + i * 60000
                const parts = r.slice(1)
                const rest = r[0] - parts.reduce((s, v) => s + v, 0)
                const ms = memoAt(i)
                const tick = new Date(t).getUTCMinutes() % 10 === 0
                return (
                  <div key={t} className="relative shrink-0 flex flex-col items-center" style={{ width: COL_W }}
                    title={`${hhmm(t)} · ${r[0]}회${sources.map((s, k) => (parts[k] ? ` · ${SOURCE_LABEL[s.toLowerCase()] ?? s} ${parts[k]}` : '')).join('')}${rest > 0 ? ` · 직접·기타 ${rest}` : ''}`}>
                    {ms.length > 0 && (
                      <>
                        <span className="absolute top-[-34px] bottom-[18px] left-1/2 border-l-2 border-dashed border-red-400 pointer-events-none" />
                        <span className="absolute top-[-34px] left-1/2 ml-1 text-[10px] font-bold text-red-500 whitespace-nowrap z-10 bg-white/90 px-0.5">{ms.map((m) => m.text).join(' / ')}</span>
                      </>
                    )}
                    <div className="flex flex-col justify-end items-center w-full" style={{ height: BAR_H }}>
                      <span className={`text-[10px] leading-3 mb-0.5 ${i === last ? 'font-bold text-red-600' : 'text-gray-700'}`}>{r[0] > 0 ? r[0] : ''}</span>
                      <div className="flex flex-col-reverse rounded-t-sm overflow-hidden" style={{ width: COL_W - 6, height: Math.round((r[0] / max) * (BAR_H - 16)) }}>
                        {parts.map((v, k) => (v > 0 ? <span key={k} style={{ background: COLORS[k], flexGrow: v, flexBasis: 0 }} /> : null))}
                        {rest > 0 && <span style={{ background: REST_COLOR, flexGrow: rest, flexBasis: 0 }} />}
                      </div>
                    </div>
                    <span className="h-[18px] text-[10px] text-gray-400 whitespace-nowrap border-t border-gray-200 w-full text-center overflow-visible">
                      {tick ? <span className="relative">{hhmm(t)}</span> : ''}
                    </span>
                  </div>
                )
              })}
            </div>
          </div>

          <div className="flex items-center gap-2 flex-wrap mt-3">
            <input value={memoText} onChange={(e) => setMemoText(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') addMemo() }}
              placeholder="지금 시각에 메모 찍기 — 예: 결제 링크 안내" maxLength={30}
              className="flex-1 min-w-[200px] text-xs border border-gray-200 rounded-lg py-2 px-3" />
            <button onClick={addMemo} className="text-xs font-bold rounded-lg py-2 px-3 bg-gray-900 text-white border-none cursor-pointer">메모 찍기</button>
            {memos.length > 0 && (
              <button onClick={() => { if (window.confirm('찍어 둔 메모를 모두 지울까요?')) saveMemos([]) }}
                className="text-xs text-gray-400 hover:text-gray-700 bg-transparent border-none cursor-pointer">메모 지우기</button>
            )}
          </div>
          {memos.length > 0 && (
            <p className="text-xs text-gray-500 mt-2">
              {memos.slice(-8).map((m) => `${hhmm(m.t)} ${m.text}`).join(' · ')} <span className="text-gray-400">(메모는 이 브라우저에만 저장됩니다)</span>
            </p>
          )}
        </>
      )}
    </div>
  )
}
