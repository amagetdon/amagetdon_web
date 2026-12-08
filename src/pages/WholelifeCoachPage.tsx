import { useEffect, useRef, useState } from 'react'
import toast from 'react-hot-toast'
import { supabase } from '../lib/supabase'
import SeoHead from '../components/SeoHead'
import SimpleMarkdown from '../components/SimpleMarkdown'

// Wholelife 설계사 코칭(김나영 4기 수강생 혜택) — /wholelife (로그인 필요)
// 첫 화면(이름·설명·로고·시작하기) → 안내문 + 고객 정보·보장분석 PDF → 5부 리포트(서버 /api/wholelife-coach) → 이어서 질문.
// PDF·고객 정보·리포트는 이 탭 메모리에만 있다(서버·브라우저 저장소에 남기지 않음, 새로고침하면 사라짐).

const NAME = 'Wholelife 설계사 코칭'
const DESCRIPTION = '보장분석 PDF와 재무 현금흐름 정보를 기반으로 고객별 보장·자산·소멸 보험료 구조를 재분류하고, 설계사 상담 코칭을 해주는 홀라이프 전용 컨설팅입니다.'
const MAX_PDF_BYTES = 3 * 1024 * 1024

const INFO_FIELDS = [
  '고객 이름', '나이', '직업 (직장인·자영업자·프리랜서·법인대표 등)', '결혼 여부', '자녀 유무 (자녀 수 포함)', '특이사항',
  '현재 보장에 대한 고민', '재무상황 및 소득', '저축·목돈·연금 준비 현황', '고객의 주요 상담 니즈', '기타 참고사항',
]

interface Status { allowed: boolean; reason?: string | null; admin?: boolean; report_used?: number; report_limit?: number; followup_used?: number; followup_limit?: number }
interface Turn { role: 'user' | 'assistant'; text: string; error?: string; done?: boolean; meta?: string }

function toBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader()
    r.onload = () => resolve(String(r.result).replace(/^data:[^,]*,/, ''))
    r.onerror = () => reject(new Error('PDF를 읽지 못했습니다.'))
    r.readAsDataURL(file)
  })
}

export default function WholelifeCoachPage() {
  const [status, setStatus] = useState<Status | null>(null)
  const [stage, setStage] = useState<'intro' | 'form' | 'chat'>('intro')
  const [info, setInfo] = useState('')
  const [file, setFile] = useState<File | null>(null)
  const [agree, setAgree] = useState(false)
  const pdfRef = useRef<string>('')
  const infoRef = useRef<string>('')
  const [turns, setTurns] = useState<Turn[]>([])
  const [busy, setBusy] = useState(false)
  const [phase, setPhase] = useState('')
  const [question, setQuestion] = useState('')
  const [model, setModel] = useState<'sonnet' | 'haiku'>('sonnet')
  const [effort, setEffort] = useState<'low' | 'medium' | 'high'>('medium')
  const bottomRef = useRef<HTMLDivElement>(null)

  const loadStatus = async () => {
    const { data, error } = await supabase.rpc('wholelife_status' as never)
    setStatus(error ? { allowed: false, reason: 'error' } : (data as unknown as Status))
  }
  useEffect(() => { void loadStatus() }, [])

  const run = async (history: Turn[]) => {
    setBusy(true)
    setPhase('')
    const startedAt = Date.now()
    setTurns([...history, { role: 'assistant', text: '' }])
    const update = (fn: (t: Turn) => Turn) => setTurns((prev) => {
      const next = prev.slice()
      next[next.length - 1] = fn(next[next.length - 1])
      return next
    })
    try {
      const { data: { session } } = await supabase.auth.getSession()
      if (!session) throw new Error('로그인이 필요합니다.')
      const res = await fetch('/api/wholelife-coach', {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${session.access_token}` },
        body: JSON.stringify({
          pdf: pdfRef.current,
          info: infoRef.current,
          turns: history.slice(1).map((t) => ({ role: t.role, text: t.text })),
          ...(status?.admin ? { model, effort } : {}),
        }),
      })
      if (!res.ok || !res.body) {
        const j = await res.json().catch(() => null) as { error?: string } | null
        throw new Error(j?.error || `요청 실패 (${res.status})`)
      }
      const reader = res.body.getReader()
      const dec = new TextDecoder()
      let buf = ''
      for (;;) {
        const { value, done } = await reader.read()
        if (done) break
        buf += dec.decode(value, { stream: true })
        const lines = buf.split('\n')
        buf = lines.pop() ?? ''
        for (const line of lines) {
          if (!line.trim()) continue
          const ev = JSON.parse(line) as { type: string; text?: string; message?: string; model?: string; effort?: string; cost_usd?: number; usage?: Record<string, number> }
          if (ev.type === 'status') setPhase(ev.text ?? '')
          else if (ev.type === 'text') update((t) => ({ ...t, text: t.text + (ev.text ?? '') }))
          else if (ev.type === 'error') update((t) => ({ ...t, error: ev.message }))
          else if (ev.type === 'done') {
            const sec = Math.round((Date.now() - startedAt) / 1000)
            const meta = ev.model
              ? `${ev.model} · ${ev.effort} · ${sec}초 · 입력 ${ev.usage?.input_tokens ?? 0}+캐시읽기 ${ev.usage?.cache_read_input_tokens ?? 0}+캐시쓰기 ${ev.usage?.cache_creation_input_tokens ?? 0} / 출력 ${ev.usage?.output_tokens ?? 0} 토큰 · 약 ${Math.round((ev.cost_usd ?? 0) * 1450)}원`
              : undefined
            update((t) => ({ ...t, done: true, meta }))
          }
        }
      }
    } catch (e) {
      update((t) => ({ ...t, error: (e as Error).message, done: true }))
    } finally {
      setBusy(false)
      setPhase('')
      void loadStatus()
    }
  }

  const startReport = async () => {
    if (!info.trim()) return toast.error('고객 정보를 입력해 주세요.')
    if (!file) return toast.error('보장분석 PDF를 첨부해 주세요.')
    if (file.type && file.type !== 'application/pdf') return toast.error('PDF 파일만 올릴 수 있습니다.')
    if (file.size > MAX_PDF_BYTES) return toast.error('PDF가 너무 큽니다. 3MB 이하로 올려 주세요.')
    if (!agree) return toast.error('개인정보 처리 안내에 동의해 주세요.')
    try { pdfRef.current = await toBase64(file) } catch (e) { return toast.error((e as Error).message) }
    infoRef.current = info.trim()
    setStage('chat')
    void run([{ role: 'user', text: `${info.trim()}\n\n📎 ${file.name}` }])
  }

  const ask = () => {
    const q = question.trim()
    if (!q || busy) return
    const last = turns[turns.length - 1]
    if (!last || last.role !== 'assistant' || !last.text || last.error) return toast.error('리포트가 끝난 뒤에 질문해 주세요.')
    setQuestion('')
    void run([...turns, { role: 'user', text: q }])
  }

  const reset = () => {
    if (busy) return
    pdfRef.current = ''
    infoRef.current = ''
    setTurns([])
    setInfo('')
    setFile(null)
    setAgree(false)
    setStage('form')
  }

  useEffect(() => { bottomRef.current?.scrollIntoView({ block: 'end' }) }, [turns.length])

  const copy = async (text: string) => {
    try { await navigator.clipboard.writeText(text); toast.success('복사했습니다.') } catch { toast.error('복사하지 못했습니다.') }
  }

  const head = (
    <div className="flex items-center gap-3">
      <img src="/wholelife-icon.png" alt="" className="w-12 h-12 rounded-xl" />
      <div>
        <div className="font-bold text-lg">{NAME}</div>
        <div className="text-xs text-gray-500">김나영 강사 4기 수강생 전용</div>
      </div>
    </div>
  )

  if (!status) return <div className="max-w-3xl mx-auto px-4 py-20 text-center text-gray-400">확인 중…</div>
  if (!status.allowed) {
    return (
      <div className="max-w-xl mx-auto px-4 py-16">
        <SeoHead override={{ title: `${NAME} | 아마겟돈 클래스`, description: DESCRIPTION }} />
        {head}
        <p className="mt-8 text-gray-700">
          {status.reason === 'not_enrolled' ? '이 기능은 김나영 강사 4기 수강생만 이용할 수 있습니다. 수강 신청한 계정으로 로그인했는지 확인해 주세요.' : '이용 자격을 확인하지 못했습니다. 잠시 후 다시 시도해 주세요.'}
        </p>
      </div>
    )
  }

  return (
    <div className="max-w-3xl mx-auto px-4 py-8 md:py-12">
      <SeoHead override={{ title: `${NAME} | 아마겟돈 클래스`, description: DESCRIPTION }} />

      {stage === 'intro' && (
        <div className="text-center py-10">
          <img src="/wholelife-icon.png" alt="" className="w-24 h-24 rounded-2xl mx-auto" />
          <h1 className="mt-5 text-2xl font-bold">{NAME}</h1>
          <p className="mt-3 text-gray-600 max-w-lg mx-auto leading-relaxed">{DESCRIPTION}</p>
          <button onClick={() => setStage('form')} className="mt-8 px-8 py-3 rounded-xl bg-[#2ED573] text-white font-bold hover:opacity-90">시작하기</button>
        </div>
      )}

      {stage === 'form' && (
        <div>
          {head}
          <div className="mt-6 rounded-xl bg-gray-50 p-4 text-[15px] leading-relaxed text-gray-800">
            <p>고객 보장분석을 시작하겠습니다. 아래 고객 정보를 입력하시고 보장분석 PDF를 함께 첨부해 주세요.</p>
            <ul className="mt-3 space-y-0.5">{INFO_FIELDS.map((f) => <li key={f}>{f}</li>)}<li>보장분석 PDF 첨부</li></ul>
            <p className="mt-3">분석 준비 정보와 PDF를 모두 받으면 계약별 추출·검증부터 진행하고, 다음 5개 항목으로 구성된 리포트를 작성하겠습니다. ① 종합소견 ② 자산소멸비중 ③ 소멸성분석 ④ 자산형분석 ⑤ 실전상담 화법</p>
            <p className="mt-3">최종 산출물은 설계사 검수 전제 초안으로 제공하며, 설계사가 3분 내 고객에게 핵심을 브리핑할 수 있도록 진단과 상담 스토리텔링까지 정리하겠습니다.</p>
          </div>

          <label className="block mt-6 font-bold text-sm">고객 정보</label>
          <textarea
            value={info}
            onChange={(e) => setInfo(e.target.value)}
            rows={8}
            maxLength={5000}
            placeholder={INFO_FIELDS.map((f) => `${f}: `).join('\n')}
            className="mt-2 w-full rounded-xl border border-gray-300 p-3 text-[15px] focus:outline-none focus:border-[#2ED573]"
          />

          <label className="block mt-5 font-bold text-sm">보장분석 PDF <span className="font-normal text-gray-500">(3MB 이하)</span></label>
          <input type="file" accept="application/pdf,.pdf" onChange={(e) => setFile(e.target.files?.[0] ?? null)} className="mt-2 block w-full text-sm" />

          <div className="mt-6 rounded-xl border border-gray-200 p-4 text-[13px] text-gray-600 leading-relaxed">
            <p className="font-bold text-gray-800">개인정보 처리 안내</p>
            <p className="mt-1">올린 PDF와 고객 정보는 리포트 작성에만 쓰이며, 분석을 위해 AI 서비스(Anthropic)로 전송됩니다. 아마겟돈 서버에는 PDF·고객 정보·리포트를 저장하지 않으며, 이 화면을 닫거나 새로고침하면 사라집니다. 고객의 주민등록번호 등 꼭 필요하지 않은 정보는 가리고 올려 주세요. 리포트는 설계사 검수 전제 초안이며 고객에게 그대로 전달하는 확정 권유문이 아닙니다.</p>
            <label className="mt-3 flex items-center gap-2 text-gray-800 cursor-pointer">
              <input type="checkbox" checked={agree} onChange={(e) => setAgree(e.target.checked)} />
              위 내용을 확인했고, 고객 동의를 받은 자료만 올립니다.
            </label>
          </div>

          {status.admin && (
            <div className="mt-4 flex gap-3 text-sm items-center text-gray-600">
              <span>관리자 시험:</span>
              <select value={model} onChange={(e) => setModel(e.target.value as 'sonnet' | 'haiku')} className="border rounded px-2 py-1"><option value="sonnet">Sonnet 5.5</option><option value="haiku">Haiku 5.5</option></select>
              <select value={effort} onChange={(e) => setEffort(e.target.value as 'low' | 'medium' | 'high')} className="border rounded px-2 py-1"><option value="low">low</option><option value="medium">medium</option><option value="high">high</option></select>
            </div>
          )}

          <div className="mt-6 flex items-center justify-between">
            <span className="text-xs text-gray-500">오늘 리포트 {status.report_used ?? 0}/{status.report_limit ?? 0}회{status.admin ? ' (관리자 제한 없음)' : ''}</span>
            <button onClick={startReport} disabled={busy} className="px-6 py-3 rounded-xl bg-[#2ED573] text-white font-bold disabled:opacity-50">분석 시작</button>
          </div>
        </div>
      )}

      {stage === 'chat' && (
        <div>
          <div className="flex items-center justify-between">
            {head}
            <button onClick={reset} disabled={busy} className="text-sm px-3 py-2 rounded-lg border border-gray-300 disabled:opacity-40">새 고객 분석</button>
          </div>
          <div className="mt-6 space-y-6">
            {turns.map((t, i) => t.role === 'user' ? (
              <div key={i} className="ml-auto max-w-[85%] rounded-2xl bg-[#2ED573]/10 px-4 py-3 text-[15px] whitespace-pre-wrap">{t.text}</div>
            ) : (
              <div key={i} className="rounded-2xl border border-gray-200 px-4 py-4 text-[15px] leading-relaxed">
                {t.text ? <SimpleMarkdown text={t.text} /> : !t.error && <div className="text-gray-500 animate-pulse">{phase || '준비 중입니다'}…{i === 1 && ' (리포트는 1~3분 걸립니다)'}</div>}
                {t.error && <div className="mt-2 text-red-600 text-sm">{t.error}</div>}
                {t.done && t.text && (
                  <div className="mt-4 flex items-center justify-between gap-2">
                    <span className="text-[11px] text-gray-400">{t.meta}</span>
                    <button onClick={() => copy(t.text)} className="text-xs px-3 py-1.5 rounded-lg border border-gray-300 shrink-0">복사</button>
                  </div>
                )}
              </div>
            ))}
          </div>
          <div ref={bottomRef} />
          <div className="sticky bottom-0 bg-white pt-4 pb-4 mt-6">
            <div className="flex gap-2">
              <textarea
                value={question}
                onChange={(e) => setQuestion(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); ask() } }}
                rows={2}
                maxLength={3000}
                placeholder="리포트에 대해 이어서 질문하세요 (예: 클로징 화법을 더 부드럽게 바꿔 주세요)"
                className="flex-1 rounded-xl border border-gray-300 p-3 text-[15px] focus:outline-none focus:border-[#2ED573]"
              />
              <button onClick={ask} disabled={busy || !question.trim()} className="px-5 rounded-xl bg-[#2ED573] text-white font-bold disabled:opacity-40">보내기</button>
            </div>
            <div className="mt-1 text-[11px] text-gray-400">오늘 질문 {status.followup_used ?? 0}/{status.followup_limit ?? 0}회 · 새로고침하면 대화가 사라집니다</div>
          </div>
        </div>
      )}
    </div>
  )
}
