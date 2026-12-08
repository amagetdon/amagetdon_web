import { useEffect, useState } from 'react'
import toast from 'react-hot-toast'
import { supabase } from './supabase'
import { MCP_URL, SITE_NAME } from './config'

// WHOLELIFE 코칭봇(김나영 4기 수강생 혜택) — 로그인 뒤 화면
// 개인 커넥터 주소 발급 + Claude / ChatGPT 연결 안내 + 사용법·주의.
// 리포트는 수강생 본인의 Claude·ChatGPT 가 쓴다. 이 사이트와 커넥터 서버는 고객 자료를 저장하지 않는다.

export const DESCRIPTION = '보장분석 PDF와 재무 현금흐름 정보를 기반으로 고객별 보장·자산·소멸 보험료 구조를 재분류하고, 설계사 상담 코칭을 해주는 홀라이프 전용 컨설팅입니다.'

interface Status { allowed: boolean; reason?: string | null; admin?: boolean }
interface KeyInfo { has_key: boolean; created_at: string | null }

const START_PROMPT = `홀라이프 보장분석 리포트 시작

고객 이름:
나이:
직업 (직장인·자영업자·프리랜서·법인대표 등):
결혼 여부:
자녀 유무 (자녀 수 포함):
특이사항 (보장·재무·니즈 등):

(보장분석 PDF 첨부)`

function Step({ n, children }: { n: number; children: React.ReactNode }) {
  return (
    <li className="flex gap-3">
      <span className="shrink-0 w-6 h-6 rounded-full bg-brand text-white text-xs font-bold grid place-items-center mt-0.5">{n}</span>
      <div className="text-sm text-slate-700 leading-relaxed">{children}</div>
    </li>
  )
}
const B = ({ children }: { children: React.ReactNode }) => <b className="text-slate-900">{children}</b>

async function copy(text: string, label: string) {
  try {
    await navigator.clipboard.writeText(text)
    toast.success(`${label} 복사했습니다.`)
  } catch {
    toast.error('복사하지 못했습니다. 직접 드래그해서 복사해 주세요.')
  }
}

export default function ConnectorPage() {
  const [status, setStatus] = useState<Status | null>(null)
  const [keyInfo, setKeyInfo] = useState<KeyInfo | null>(null)
  const [url, setUrl] = useState('')
  const [busy, setBusy] = useState(false)
  const [tab, setTab] = useState<'claude' | 'chatgpt'>('claude')

  const load = async () => {
    const [s, k] = await Promise.all([
      supabase.rpc('wholelife_status' as never),
      supabase.rpc('wholelife_mcp_key_info' as never),
    ])
    setStatus(s.error ? { allowed: false, reason: 'error' } : (s.data as unknown as Status))
    setKeyInfo(k.error ? null : (k.data as unknown as KeyInfo))
  }
  useEffect(() => { void load() }, [])

  const issue = async () => {
    if (keyInfo?.has_key && !window.confirm('새 주소를 만들면 지금 연결된 주소는 더 이상 작동하지 않습니다.\nClaude·ChatGPT 에 새 주소로 다시 연결해야 합니다. 계속할까요?')) return
    setBusy(true)
    const { data, error } = await supabase.rpc('wholelife_issue_mcp_key' as never)
    setBusy(false)
    const r = data as unknown as { ok: boolean; key?: string; reason?: string } | null
    if (error || !r?.ok || !r.key) {
      toast.error(r?.reason === 'not_enrolled' ? '4기 수강 정보가 확인되지 않습니다.' : '주소를 만들지 못했습니다. 잠시 후 다시 시도해 주세요.')
      return
    }
    setUrl(`${MCP_URL}?key=${r.key}`)
    setKeyInfo({ has_key: true, created_at: new Date().toISOString() })
  }

  if (!status) return <div className="py-24 text-center text-slate-400">확인 중…</div>

  if (!status.allowed) {
    return (
      <main className="max-w-3xl mx-auto px-4 py-16 text-center">
        <p className="text-lg font-bold text-brand-dark">이용 대상이 아닙니다</p>
        <p className="mt-3 text-sm text-slate-600 leading-relaxed">
          {SITE_NAME}은 김나영 강사 4기 수강생 전용입니다.<br />
          아마겟돈 클래스에서 수강 신청한 계정(카카오/구글)으로 로그인했는지 확인해 주세요.
        </p>
      </main>
    )
  }

  return (
    <main className="max-w-3xl mx-auto px-4 py-8 space-y-6">
      <section className="bg-white rounded-2xl border border-slate-200 p-6">
        <h1 className="text-xl font-extrabold text-brand-dark">내 AI에 홀라이프 코칭봇 연결하기</h1>
        <p className="mt-2 text-sm text-slate-600 leading-relaxed">
          {DESCRIPTION}<br />
          쓰고 계신 <B>Claude</B> 또는 <B>ChatGPT</B>에 아래 개인 주소를 한 번 연결해 두면, 보장분석 PDF를 올릴 때마다 홀라이프 기준으로 리포트와 상담 화법을 만들어 줍니다.
        </p>
      </section>

      <section className="bg-white rounded-2xl border border-slate-200 p-6">
        <h2 className="font-bold text-brand-dark">1단계 · 내 커넥터 주소 받기</h2>
        {url ? (
          <div className="mt-4">
            <div className="flex gap-2">
              <input readOnly value={url} onFocus={(e) => e.currentTarget.select()} className="flex-1 min-w-0 px-3 py-2.5 rounded-lg border border-slate-300 bg-slate-50 text-xs font-mono" />
              <button onClick={() => copy(url, '주소를')} className="shrink-0 px-4 rounded-lg bg-brand text-white text-sm font-bold">복사</button>
            </div>
            <p className="mt-3 text-xs text-rose-600 leading-relaxed">
              이 주소는 지금 한 번만 보여 드립니다. 바로 아래 2단계대로 연결해 주세요.<br />
              본인 전용 주소입니다. 다른 사람에게 공유하지 마세요(공유된 주소는 새로 만들면 바로 막힙니다).
            </p>
          </div>
        ) : (
          <div className="mt-4">
            {keyInfo?.has_key && (
              <p className="text-sm text-slate-600 mb-3">
                {keyInfo.created_at ? `${new Date(keyInfo.created_at).toLocaleDateString('ko-KR')}에 ` : ''}만든 주소가 있습니다. 이미 연결했다면 그대로 쓰시면 됩니다.<br />
                주소를 잃어버렸거나 다른 기기·계정에 새로 연결하려면 새 주소를 만들어 주세요(이전 주소는 막힙니다).
              </p>
            )}
            <button disabled={busy} onClick={issue} className="px-5 py-3 rounded-xl bg-brand text-white font-bold disabled:opacity-50">
              {busy ? '만드는 중…' : keyInfo?.has_key ? '새 주소 만들기' : '내 주소 만들기'}
            </button>
          </div>
        )}
      </section>

      <section className="bg-white rounded-2xl border border-slate-200 p-6">
        <h2 className="font-bold text-brand-dark">2단계 · 내 AI에 연결하기</h2>
        <div className="mt-4 inline-flex rounded-lg border border-slate-300 p-1 text-sm">
          {(['claude', 'chatgpt'] as const).map((t) => (
            <button key={t} onClick={() => setTab(t)} className={`px-4 py-1.5 rounded-md font-bold ${tab === t ? 'bg-brand text-white' : 'text-slate-600'}`}>
              {t === 'claude' ? 'Claude' : 'ChatGPT'}
            </button>
          ))}
        </div>

        {tab === 'claude' ? (
          <div className="mt-5">
            <p className="text-xs text-slate-500">필요 요금제: Claude Pro 이상(Pro·Max·Team·Enterprise). 연결은 PC 웹(claude.ai)에서 한 번만 하면 됩니다.</p>
            <ol className="mt-4 space-y-3">
              <Step n={1}>PC 브라우저에서 <B>claude.ai</B>에 로그인합니다.</Step>
              <Step n={2}>왼쪽 아래 내 이름 → <B>설정(Settings)</B> → <B>커넥터(Connectors)</B> 메뉴로 들어갑니다.</Step>
              <Step n={3}><B>커넥터 추가</B> → <B>사용자 지정 커넥터 추가(Add custom connector)</B>를 누릅니다.</Step>
              <Step n={4}>이름에 <B>WHOLELIFE 코칭봇</B>, URL 칸에 1단계에서 복사한 주소를 붙여 넣고 <B>추가</B>를 누릅니다. (고급 설정·OAuth 칸은 비워 둡니다)</Step>
              <Step n={5}>추가하면 기본으로 켜져 있어 따로 켤 필요가 없습니다. 꺼져 있는지 보려면 새 채팅 입력창 왼쪽 아래 <B>+</B> 버튼 → <B>커넥터</B> 목록에서 <B>WHOLELIFE 코칭봇</B> 스위치를 확인합니다.</Step>
              <Step n={6}>처음 쓸 때 도구 사용 허락을 물으면 <B>항상 허용</B>을 눌러 두면 편합니다.</Step>
            </ol>
          </div>
        ) : (
          <div className="mt-5">
            <p className="text-xs text-slate-500">필요 요금제: ChatGPT Business 이상(Business·Enterprise·Edu). 연결은 PC 웹(chatgpt.com)에서 합니다. 회사 워크스페이스라면 관리자가 사용자 지정 커넥터를 허용해 두어야 합니다.</p>
            <ol className="mt-4 space-y-3">
              <Step n={1}>PC 브라우저에서 <B>chatgpt.com</B>에 로그인합니다.</Step>
              <Step n={2}>왼쪽 아래 내 이름 → <B>설정</B> → <B>앱 및 커넥터(Apps & Connectors)</B>로 들어갑니다.</Step>
              <Step n={3}><B>만들기(Create)</B> 또는 <B>+ 사용자 지정 MCP 서버 추가</B>를 누릅니다. (메뉴가 안 보이면 같은 화면 아래 <B>고급 설정 → 개발자 모드</B>를 켭니다)</Step>
              <Step n={4}>이름에 <B>WHOLELIFE 코칭봇</B>, MCP 서버 URL에 1단계 주소를 붙여 넣고, 인증은 <B>없음(No authentication)</B>을 고른 뒤 만듭니다.</Step>
              <Step n={5}>새 채팅에서 입력창 <B>+</B> → 커넥터(또는 개발자 모드) 목록에서 <B>WHOLELIFE 코칭봇</B>을 켭니다.</Step>
            </ol>
          </div>
        )}
      </section>

      <section className="bg-white rounded-2xl border border-slate-200 p-6">
        <h2 className="font-bold text-brand-dark">3단계 · 리포트 만들기</h2>
        <p className="mt-2 text-sm text-slate-600 leading-relaxed">
          새 채팅에 아래 내용을 채워 보내고, 고객의 <B>보장분석 PDF</B>를 함께 첨부하세요. 코칭봇이 ① 종합소견 ~ ⑤ 실전 상담 화법까지 정리합니다. 이어서 “화법을 더 부드럽게”, “클로징 다시” 처럼 질문하면 됩니다.
        </p>
        <div className="mt-3 relative">
          <pre className="whitespace-pre-wrap text-xs bg-slate-50 border border-slate-200 rounded-lg p-4 text-slate-700">{START_PROMPT}</pre>
          <button onClick={() => copy(START_PROMPT, '양식을')} className="absolute top-2 right-2 px-3 py-1 rounded-md bg-white border border-slate-300 text-xs font-bold">복사</button>
        </div>
      </section>

      <section className="bg-brand-soft rounded-2xl p-6 text-sm text-slate-700 leading-relaxed space-y-2">
        <h2 className="font-bold text-brand-dark">꼭 읽어 주세요</h2>
        <p>· 결과물은 <B>설계사 검수 전제 초안</B>입니다. 고객에게 그대로 전달하는 확정 권유문이 아닙니다.</p>
        <p>· 고객 PDF와 정보는 수강생 본인의 Claude·ChatGPT 계정에서 처리됩니다. 고객에게 분석 동의를 받은 자료만 올리고, 주민등록번호 등 불필요한 정보는 가리고 올려 주세요.</p>
        <p>· 코칭봇 서버는 계약 숫자를 받아 홀라이프 기준으로 판정만 하고, 고객 정보·계약 내용을 저장하지 않습니다(이용 시각과 횟수만 기록).</p>
        <p>· <B>개인 커넥터 주소를 무단으로 공유해서 사용하지 마세요.</B> 주소마다 누가 언제 사용했는지 모두 기록되어 식별됩니다.</p>
      </section>
    </main>
  )
}
