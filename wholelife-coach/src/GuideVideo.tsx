// 사용 및 연동 가이드 영상 — 로그인 화면·연결 화면 맨 위에 강조해서 보여 준다 (12/18 대표님 요청)
// 영상: public/guide/usage-guide.mp4 (원본 카톡 영상 3분 45초, 720p, 소리 없음 → 웹용으로 다시 인코딩)
export default function GuideVideo({ className = '' }: { className?: string }) {
  return (
    <section className={`rounded-2xl border-2 border-brand bg-white p-4 sm:p-6 shadow-md ${className}`}>
      <div className="flex items-center gap-2">
        <span className="shrink-0 rounded-full bg-rose-500 px-2.5 py-1 text-[11px] font-extrabold text-white">필독</span>
        <h2 className="text-lg sm:text-xl font-extrabold text-brand-dark">사용 및 연동 가이드</h2>
      </div>
      <p className="mt-2 text-sm text-slate-600 leading-relaxed">
        처음이라면 <b className="text-slate-900">이 영상부터 끝까지 봐 주세요.</b> 로그인 → 내 주소 받기 → Claude·ChatGPT 연결 → 리포트 만들기까지 한 번에 보여 드립니다. (약 4분)
      </p>
      <video
        className="mt-4 w-full rounded-xl border border-slate-200 bg-black aspect-video"
        src="/guide/usage-guide.mp4"
        poster="/guide/usage-guide-poster.jpg"
        controls
        playsInline
        preload="metadata"
      />
    </section>
  )
}
