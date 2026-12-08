import { useEffect, useState } from 'react'
import toast from 'react-hot-toast'
import { supabase } from './supabase'
import { MCP_URL, SITE_NAME } from './config'

// WHOLELIFE 코칭봇(김나영 1~4기 수강생 혜택) — 로그인 뒤 화면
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
// 캡처 + 빨간 표시(상자 좌표는 그림 크기 대비 %: [x, y, 너비, 높이])
function Shot({ src, alt, boxes = [] }: { src: string; alt: string; boxes?: [number, number, number, number][] }) {
  return (
    <a href={src} target="_blank" rel="noreferrer" className="mt-3 relative inline-block max-w-full align-top rounded-lg overflow-hidden border border-slate-200 shadow-sm">
      <img src={src} alt={alt} className="block max-w-full h-auto" loading="lazy" />
      {boxes.map(([x, y, w, h], i) => (
        <span key={i} className="absolute rounded-md border-[3px] border-rose-500" style={{ left: `${x}%`, top: `${y}%`, width: `${w}%`, height: `${h}%` }} />
      ))}
    </a>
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
      toast.error(r?.reason === 'not_enrolled' ? '아마겟돈 클래스 수강권과 같은 계정이 아닙니다. 카카오톡 채널로 요청해 주세요.' : '주소를 만들지 못했습니다. 잠시 후 다시 시도해 주세요.')
      return
    }
    setUrl(`${MCP_URL}?key=${r.key}`)
    setKeyInfo({ has_key: true, created_at: new Date().toISOString() })
  }

  if (!status) return <div className="py-24 text-center text-slate-400">확인 중…</div>

  if (!status.allowed) {
    return (
      <main className="max-w-3xl mx-auto px-4 py-16 text-center">
        <p className="text-lg font-bold text-brand-dark">아마겟돈 클래스 수강권과 동일한 계정이 아니예요!</p>
        <p className="mt-3 text-sm text-slate-600 leading-relaxed">
          {SITE_NAME}은 김나영 강사 1~4기 수강생 전용입니다.<br />
          아마겟돈 클래스에서 수강 신청한 계정(카카오/구글)으로 로그인했는지 먼저 확인해 주세요.<br />
          그래도 안 되면 아래 카카오톡 채널로 <B>이름·연락처·수강 기수</B>를 보내 이용 요청해 주세요.
        </p>
        <a href="http://pf.kakao.com/_zPMPn" target="_blank" rel="noopener noreferrer"
          className="mt-6 inline-flex items-center gap-2 rounded-lg bg-[#FEE500] px-5 py-3 text-sm font-bold text-[#191919] hover:brightness-95">
          카카오톡 채널로 이용 요청하기
        </a>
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
            <ol className="mt-4 space-y-6">
              <Step n={1}>PC 브라우저에서 <B>claude.ai</B>에 로그인합니다.</Step>
              <Step n={2}>
                왼쪽 메뉴에서 <B>플러그인</B>을 누르고, 오른쪽 위 검은 <B>추가</B> 버튼을 누릅니다.
                <Shot src="/guide/claude-1-plugins.png" alt="Claude 플러그인 화면" boxes={[[0.8, 86, 32.4, 12.4], [87.2, 29.2, 8.2, 11.2]]} />
              </Step>
              <Step n={3}>
                펼쳐진 메뉴에서 <B>커스텀 커넥터 추가</B>를 누릅니다.
                <Shot src="/guide/claude-2-add-menu.png" alt="추가 메뉴" boxes={[[61.6, 35.4, 34.8, 12.4]]} />
              </Step>
              <Step n={4}>
                <B>서버 URL</B> 칸에 1단계에서 복사한 내 주소를 그대로 붙여 넣고(끝의 <code>?key=…</code>까지) <B>계속</B>을 누릅니다. 이름은 자동으로 <B>WHOLELIFE 코칭봇</B>이 됩니다.
                <Shot src="/guide/claude-3-url.png" alt="커스텀 커넥터 추가 입력창" boxes={[[22.6, 37.2, 74.6, 12], [89.2, 82, 8.2, 10.8]]} />
                <p className="mt-1 text-xs text-slate-500">그림의 주소는 예시입니다(키는 가려져 있음). 반드시 본인 주소를 붙여 넣으세요.</p>
              </Step>
              <Step n={5}>
                <B>플러그인 → 모두 보기(내 플러그인)</B> 목록에 <B>WHOLELIFE 코칭봇</B>(사용자 지정 커넥터)이 보이면 연결된 것입니다.
                <Shot src="/guide/claude-4-list.png" alt="내 플러그인 목록" boxes={[[1, 86.8, 97, 12.6]]} />
              </Step>
              <Step n={6}>
                새 채팅 입력창 왼쪽 <B>+</B> → <B>플러그인</B> → <B>커넥터</B>에서 <B>WHOLELIFE 코칭봇</B> 스위치가 켜져 있는지 확인합니다(추가하면 기본으로 켜져 있음). 처음 쓸 때 도구 사용 허락을 물으면 <B>항상 허용</B>을 눌러 두면 편합니다.
                <Shot src="/guide/claude-5-composer.png" alt="채팅 입력창 + 메뉴의 커넥터 목록" boxes={[[2, 27.8, 96, 8.4], [2, 69, 82, 7.8]]} />
              </Step>
            </ol>
          </div>
        ) : (
          <div className="mt-5">
            <p className="text-xs text-slate-500">필요 요금제: ChatGPT Business 이상(Business·Enterprise·Edu). 연결은 PC 웹(chatgpt.com)에서 합니다. 회사 워크스페이스라면 관리자가 사용자 지정 커넥터를 허용해 두어야 합니다.</p>
            <ol className="mt-4 space-y-6">
              <Step n={1}>PC 브라우저에서 <B>chatgpt.com</B>에 로그인합니다.</Step>
              <Step n={2}>
                화면 맨 왼쪽 세로 아이콘 줄에서 <B>플러그인</B> 아이콘(빨간 표시)을 눌러 <B>플러그인</B> 화면을 엽니다. 오른쪽 위 검은 <B>추가</B> 버튼을 누릅니다.
                <Shot src="/guide/gpt-1-plugins.png" alt="ChatGPT 플러그인 화면" boxes={[[0.5, 54.5, 3.6, 14], [90.8, 4.4, 8.4, 14.2]]} />
              </Step>
              <Step n={3}>
                펼쳐진 메뉴에서 <B>사용자 지정 MCP 서버 추가</B>를 누릅니다.
                <Shot src="/guide/gpt-2-add-menu.png" alt="추가 메뉴" boxes={[[58.2, 66.5, 38.6, 17]]} />
              </Step>
              <Step n={4}>
                입력창이 뜨면 아래처럼 채웁니다.
                <ul className="mt-2 space-y-1 list-disc pl-5">
                  <li><B>이름</B>: WHOLELIFE 코칭봇</li>
                  <li><B>연결</B>: <B>서버 URL</B>이 선택된 상태에서 1단계에서 복사한 내 주소를 그대로 붙여 넣기(끝의 <code>?key=…</code>까지)</li>
                  <li><B>인증</B>: 처음엔 OAuth로 되어 있습니다. 눌러서 <B>인증 없음</B>으로 바꿉니다</li>
                  <li>아래 <B>이해했으며 계속 진행하겠습니다</B>에 체크한 뒤 <B>플러그인으로 생성</B>을 누릅니다</li>
                </ul>
                <Shot src="/guide/gpt-3-form.png" alt="사용자 지정 MCP 서버 추가 입력창" boxes={[[2.4, 22, 95, 6.4], [2.4, 46.6, 95, 6.2], [2.4, 57.8, 95, 6.2], [2.4, 74.2, 95, 16], [70.8, 91.4, 26.8, 6.4]]} />
                <p className="mt-1 text-xs text-slate-500">그림의 주소는 예시입니다(키는 가려져 있음). 반드시 본인 주소를 붙여 넣으세요.</p>
              </Step>
              <Step n={5}>
                새 채팅 입력창 왼쪽 <B>+</B> 버튼을 누르면 목록 아래쪽에 <B>WHOLELIFE 코칭봇</B>이 보입니다. 눌러서 켠 뒤 3단계 양식과 PDF를 보내면 됩니다. 도구 사용 허락을 물으면 허용합니다.
                <Shot src="/guide/gpt-4-composer.png" alt="채팅 입력창 + 메뉴" boxes={[[1.6, 3, 6, 10]]} />
              </Step>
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

        <h3 className="mt-8 font-bold text-brand-dark">사용 예시 (실제 화면)</h3>
        <p className="mt-1 text-xs text-slate-500">실제 고객 자료로 돌린 화면입니다. 고객 이름 등 개인정보는 가렸습니다.</p>
        <ol className="mt-4 space-y-6">
          <Step n={1}>
            새 채팅에 <B>보장분석 PDF</B>를 첨부하고, 위 양식을 채워 보냅니다.
            <Shot src="/guide/use-1-start.png" alt="PDF 첨부와 시작 양식" boxes={[[81.5, 0.5, 15.5, 19], [35.4, 23.3, 61, 32.5]]} />
          </Step>
          <Step n={2}>
            처음 쓸 때는 도구마다 한 번씩 사용 허락을 묻습니다(3~4번). 매번 묻지 않도록 <B>항상 허용</B>을 누르세요.
            <Shot src="/guide/use-2-allow.png" alt="도구 사용 허락 창" boxes={[[57, 57, 15.2, 16]]} />
          </Step>
          <Step n={3}>
            몇 분 뒤 PDF 확인 문단부터 ① 종합 소견 ~ ⑤ 실전 상담 화법까지 리포트 전문이 채팅에 나옵니다. 주요 보장은 홀라이프 기준과 표로 비교해 줍니다.
            <Shot src="/guide/use-3-report.png" alt="리포트 중 주요 보장 비교표" />
          </Step>
          <Step n={4}>
            같은 채팅에서 이어서 물어보면 됩니다. 예: 고객 반응에 어떻게 답할지, 화법을 더 부드럽게, 클로징 다시.
            <Shot src="/guide/use-4-followup.png" alt="이어서 질문하고 답 받기" boxes={[[16, 3.5, 82, 18.5]]} />
          </Step>
          <Step n={5}>
            고객에게 줄 자료가 필요하면 <B>“고객에게 줄 제안서 PDF로 만들어 주세요”</B>라고 요청하세요. 상담 화법·내부 메모를 뺀 고객용 제안서를 만들어 줍니다. 아래는 실제로 만든 제안서 예시입니다.
            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              <Shot src="/guide/use-pdf-1.png" alt="고객용 제안서 1쪽 — 종합 소견" />
              <Shot src="/guide/use-pdf-2.png" alt="고객용 제안서 3쪽 — 보장 진단" />
            </div>
          </Step>
        </ol>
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
