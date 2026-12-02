import { useEffect, type RefObject } from 'react'

/**
 * 상세 이미지 미리 받기 — 첫 화면이 다 뜬 뒤(페이지 load + 잠깐 쉬고) 아직 안 받은 상세 이미지를
 * 위에서부터 차례로(동시에 3장) 받아 둔다. 스크롤해서 내려가면 이미 받아 둔 그림이라 바로 보인다.
 * (loading=lazy 만 쓰면 화면 가까이 와서야 받기 시작해 빈 회색 칸이 보였다 — 12/2 최형기 42·김나영 155)
 * 첫 화면 속도는 그대로: 첫 장은 원래대로 먼저 받고, 미리 받기는 그 뒤에 시작한다.
 */
export function usePrefetchLandingImages(ref: RefObject<HTMLElement | null>, key: string | null | undefined) {
  useEffect(() => {
    if (!key) return
    // 데이터 절약 모드면 하지 않는다
    const conn = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection
    if (conn?.saveData) return
    let cancelled = false
    let timer: number | undefined

    const run = async () => {
      const root = ref.current
      if (!root || cancelled) return
      // 첫 장(첫 화면)이 다 받아질 때까지 기다린다 — 최대 4초
      const first = root.querySelector<HTMLImageElement>('img')
      if (first && !first.complete) {
        await new Promise<void>((resolve) => {
          first.addEventListener('load', () => resolve(), { once: true })
          first.addEventListener('error', () => resolve(), { once: true })
          window.setTimeout(resolve, 4000)
        })
      }
      if (cancelled) return
      const queue = [...root.querySelectorAll<HTMLImageElement>('img[loading="lazy"]')].filter((img) => !img.complete)
      const next = async (): Promise<void> => {
        const img = queue.shift()
        if (!img || cancelled) return
        if (!img.complete && img.isConnected) {
          await new Promise<void>((resolve) => {
            const done = () => { img.removeEventListener('load', done); img.removeEventListener('error', done); resolve() }
            img.addEventListener('load', done)
            img.addEventListener('error', done)
            window.setTimeout(done, 15000)
            img.loading = 'eager'
          })
        }
        return next()
      }
      await Promise.all([next(), next(), next()])
    }

    const start = () => { timer = window.setTimeout(run, 300) }
    if (document.readyState === 'complete') start()
    else window.addEventListener('load', start, { once: true })
    return () => {
      cancelled = true
      window.removeEventListener('load', start)
      if (timer) window.clearTimeout(timer)
    }
  }, [ref, key])
}
