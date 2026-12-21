import { useCallback, useEffect, useRef, useState } from 'react'
import VideoEmbed from './VideoEmbed'
import { parseVideoUrl } from '../utils/videoUrl'
import { supabase } from '../lib/supabase'

interface VideoPlayerModalProps {
  isOpen: boolean
  onClose: () => void
  videoUrl: string
  title?: string
  /** 있으면 비메오 영상의 시청 위치를 계정에 저장하고, 다시 열 때 보던 곳부터 재생한다(강의실 전용) */
  resume?: { userId: string; itemId: number }
}

const VIMEO_ORIGIN = 'https://player.vimeo.com'
const SAVE_EVERY_MS = 10000
const MIN_RESUME_SEC = 10 // 이보다 앞이면 처음부터
const END_MARGIN_SEC = 15 // 끝에서 이만큼 안쪽이면 다 본 것으로 보고 처음부터
const mmss = (s: number) => {
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = Math.floor(s % 60)
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}` : `${m}:${String(sec).padStart(2, '0')}`
}

function VideoPlayerModal({ isOpen, onClose, videoUrl, title, resume }: VideoPlayerModalProps) {
  const info = parseVideoUrl(videoUrl)
  const vimeoKey = resume && info?.provider === 'vimeo' && info.videoId ? `vimeo:${info.videoId}` : null
  const userId = resume?.userId
  const itemId = resume?.itemId

  // startAt: undefined = 저장된 위치 확인 중, 숫자 = 그 초부터 재생
  const [startAt, setStartAt] = useState<number | undefined>(undefined)
  const [resumedFrom, setResumedFrom] = useState(0)
  const frame = useRef<HTMLIFrameElement>(null)
  const pos = useRef({ sec: 0, dur: 0, savedSec: -1, savedAt: 0 })

  // 저장된 위치 읽기 — 표가 아직 없거나 조회가 늦으면 처음부터 재생한다
  useEffect(() => {
    if (!isOpen || !vimeoKey || !userId || itemId == null) return
    let alive = true
    pos.current = { sec: 0, dur: 0, savedSec: -1, savedAt: 0 }
    const fallback = window.setTimeout(() => { if (alive) setStartAt((v) => v ?? 0) }, 1500)
    supabase.from('video_watch_positions' as never)
      .select('position_sec, duration_sec')
      .eq('user_id', userId).eq('curriculum_item_id', itemId).eq('video_key', vimeoKey)
      .maybeSingle()
      .then(({ data }) => {
        if (!alive) return
        const row = data as { position_sec: number; duration_sec: number | null } | null
        const p = row?.position_sec ?? 0
        const ok = p >= MIN_RESUME_SEC && (!row?.duration_sec || p < row.duration_sec - END_MARGIN_SEC)
        setStartAt((v) => { if (v !== undefined) return v; if (ok) setResumedFrom(p); return ok ? p : 0 })
      })
    return () => { alive = false; window.clearTimeout(fallback) }
  }, [isOpen, vimeoKey, userId, itemId])

  const save = useCallback(() => {
    const c = pos.current
    if (!vimeoKey || !userId || itemId == null) return
    const sec = Math.floor(c.sec)
    if (sec <= 0 || sec === c.savedSec) return
    c.savedSec = sec; c.savedAt = Date.now()
    supabase.from('video_watch_positions' as never)
      .upsert({ user_id: userId, curriculum_item_id: itemId, video_key: vimeoKey, position_sec: sec, duration_sec: c.dur ? Math.floor(c.dur) : null, updated_at: new Date().toISOString() } as never)
      .then(() => {}, () => {})
  }, [vimeoKey, userId, itemId])

  // 비메오 플레이어가 보내는 재생 위치를 받아 10초마다 저장, 닫거나 화면을 떠날 때 한 번 더 저장
  useEffect(() => {
    if (!isOpen || !vimeoKey) return
    const post = (method: string, value?: string) => frame.current?.contentWindow?.postMessage(JSON.stringify(value === undefined ? { method } : { method, value }), VIMEO_ORIGIN)
    const listen = () => post('addEventListener', 'timeupdate')
    // timeupdate 를 못 받는 환경에 대비해 5초마다 현재 위치를 직접 물어본다
    const poll = window.setInterval(() => { post('getCurrentTime'); if (!pos.current.dur) post('getDuration') }, 5000)
    const onMessage = (e: MessageEvent) => {
      if (e.origin !== VIMEO_ORIGIN || e.source !== frame.current?.contentWindow) return
      let d: { event?: string; method?: string; value?: unknown; data?: { seconds?: number; duration?: number } }
      try { d = typeof e.data === 'string' ? JSON.parse(e.data) : e.data } catch { return }
      if (d?.event === 'ready') listen()
      if (d?.method === 'getDuration' && typeof d.value === 'number') pos.current.dur = d.value
      if (d?.method === 'getCurrentTime' && typeof d.value === 'number') {
        pos.current.sec = d.value
        if (Date.now() - pos.current.savedAt >= SAVE_EVERY_MS) save()
      }
      if (d?.event === 'timeupdate' && typeof d.data?.seconds === 'number') {
        pos.current.sec = d.data.seconds
        if (d.data.duration) pos.current.dur = d.data.duration
        if (Date.now() - pos.current.savedAt >= SAVE_EVERY_MS) save()
      }
    }
    const onHide = () => save()
    window.addEventListener('message', onMessage)
    window.addEventListener('pagehide', onHide)
    document.addEventListener('visibilitychange', onHide)
    return () => {
      window.clearInterval(poll)
      window.removeEventListener('message', onMessage)
      window.removeEventListener('pagehide', onHide)
      document.removeEventListener('visibilitychange', onHide)
      save()
    }
  }, [isOpen, vimeoKey, save])

  if (!isOpen) return null

  const restart = () => { setResumedFrom(0); pos.current.sec = 0; setStartAt(0) }

  return (
    <div
      className="fixed inset-0 bg-black/80 z-50 flex items-center justify-center px-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
    >
      <div
        className="w-full max-w-[900px] relative"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between mb-3">
          {title && <p className="text-white font-bold text-sm truncate flex-1">{title}</p>}
          <button
            onClick={onClose}
            className="text-white/60 hover:text-white bg-transparent border-none cursor-pointer text-xl ml-4"
            aria-label="닫기"
          >
            <i className="ti ti-x" />
          </button>
        </div>
        {vimeoKey && resumedFrom > 0 && (
          <p className="text-white/80 text-xs mb-2 flex items-center gap-2 flex-wrap">
            <i className="ti ti-player-play" /> 보던 곳({mmss(resumedFrom)})부터 이어서 봅니다.
            <button onClick={restart} className="underline text-white bg-transparent border-none p-0 cursor-pointer text-xs">처음부터 보기</button>
          </p>
        )}
        <div className="bg-black rounded-xl overflow-hidden">
          {vimeoKey && info ? (
            <div className="aspect-video">
              {startAt !== undefined && (
                <iframe
                  key={startAt}
                  ref={frame}
                  src={`${info.embedUrl}${startAt > 0 ? `#t=${Math.floor(startAt)}s` : ''}`}
                  title="동영상 플레이어"
                  allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                  allowFullScreen
                  onLoad={() => frame.current?.contentWindow?.postMessage(JSON.stringify({ method: 'addEventListener', value: 'timeupdate' }), VIMEO_ORIGIN)}
                  className="w-full h-full border-0"
                />
              )}
            </div>
          ) : (
            <VideoEmbed url={videoUrl} />
          )}
        </div>
      </div>
    </div>
  )
}

export default VideoPlayerModal
