import { useEffect, useState } from 'react'
import GuideVideo from './GuideVideo'
import type { Session } from '@supabase/supabase-js'
import toast from 'react-hot-toast'
import { supabase } from './supabase'
import { SITE_NAME } from './config'
import ConnectorPage, { DESCRIPTION } from './ConnectorPage'

// 카카오 — 아마겟돈 클래스와 같은 동의항목(콘솔에 등록된 항목만, 다르면 KOE205)
const KAKAO_SCOPES = 'account_email profile_nickname profile_image name gender age_range phone_number birthyear birthday'

export default function App() {
  const [session, setSession] = useState<Session | null | undefined>(undefined)

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => setSession(data.session))
    const { data } = supabase.auth.onAuthStateChange((_e, s) => setSession(s))
    return () => data.subscription.unsubscribe()
  }, [])

  const login = async (provider: 'kakao' | 'google') => {
    const { error } = await supabase.auth.signInWithOAuth({
      provider,
      options: { redirectTo: `${window.location.origin}/`, scopes: provider === 'kakao' ? KAKAO_SCOPES : undefined },
    })
    if (error) toast.error('로그인을 시작하지 못했습니다. 잠시 후 다시 시도해 주세요.')
  }
  const logout = async () => {
    await supabase.auth.signOut({ scope: 'local' }).catch(() => {})
    setSession(null)
  }

  if (session === undefined) return <div className="min-h-screen grid place-items-center text-slate-400">불러오는 중…</div>

  if (!session) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center gap-6 px-4 py-10">
        <GuideVideo className="w-full max-w-3xl" />
        <div className="w-full max-w-md bg-white rounded-3xl shadow-sm border border-slate-200 p-8 text-center">
          <img src="/icon.png" alt="" className="w-24 h-24 mx-auto" />
          <h1 className="mt-4 text-2xl font-extrabold tracking-tight text-brand-dark">{SITE_NAME}</h1>
          <p className="mt-3 text-sm text-slate-600 leading-relaxed">{DESCRIPTION}</p>
          <div className="mt-8 space-y-2.5">
            <button onClick={() => login('kakao')} className="w-full py-3 rounded-xl bg-[#FEE500] text-[#191919] font-bold">카카오로 로그인</button>
            <button onClick={() => login('google')} className="w-full py-3 rounded-xl border border-slate-300 font-bold text-slate-700">구글로 로그인</button>
          </div>
          <p className="mt-5 text-xs text-slate-500 leading-relaxed">김나영 강사 1~4기 수강생 전용입니다.<br />아마겟돈 클래스에서 수강 신청한 계정으로 로그인해 주세요.</p>
        </div>
      </div>
    )
  }

  return (
    <div className="min-h-screen">
      <header className="bg-white border-b border-slate-200">
        <div className="max-w-3xl mx-auto px-4 h-14 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <img src="/icon.png" alt="" className="w-8 h-8" />
            <span className="font-extrabold text-brand-dark tracking-tight">{SITE_NAME}</span>
          </div>
          <button onClick={logout} className="text-xs text-slate-500 hover:text-slate-800">로그아웃</button>
        </div>
      </header>
      <ConnectorPage />
    </div>
  )
}
