import { useEffect, useRef, useState } from 'react'

// 받은 HTML 랜딩을 강의 상세 화면 안에 넣는다(landing_doc = { static: '<slug>' }).
// 같은 사이트의 파일이라 안쪽 문서를 직접 다룬다:
//  - 높이를 내용에 맞춰 늘려 안쪽 스크롤 없이 한 화면처럼 보이게 한다
//  - 랜딩 자체의 하단 고정 바는 숨긴다(강의 화면의 신청 버튼이 그 역할)
//  - 랜딩 안의 신청 버튼(a.cta, #apply, 설정한 applyHrefs)은 사이트의 신청 흐름을 탄다
//  - planCards 를 주면 그 가격 카드를 눌렀을 때 같은 순서의 플랜을 골라 신청 흐름을 탄다
//  - applySelectors 에 맞는 칸(링크가 아닌 버튼 모양 그림 등)도 신청 흐름을 탄다
//  - countSelector 에 맞는 칸의 글자를 '지금 N명 신청 중' 숫자(count)로 바꾼다

const EMBED_CSS = 'html,body{overflow:hidden!important}.sticky,.y-sticky,.editbar{display:none!important}'

export default function StaticLandingEmbed({ src, title, onApply, applyHrefs, planCards, applySelectors, countSelector, count }: {
  src: string
  title: string
  onApply: (planIndex?: number) => void
  applyHrefs?: string[]
  planCards?: string
  applySelectors?: string
  countSelector?: string
  count?: number | null
}) {
  const ref = useRef<HTMLIFrameElement>(null)
  const applyRef = useRef(onApply)
  const [height, setHeight] = useState(1200)
  const [loaded, setLoaded] = useState(0)

  useEffect(() => { applyRef.current = onApply }, [onApply])

  useEffect(() => {
    const frame = ref.current
    if (!frame) return
    let off: (() => void) | undefined

    const mount = () => {
      off?.()
      const doc = frame.contentDocument
      if (!doc?.body) return
      const style = doc.createElement('style')
      style.textContent = EMBED_CSS + [planCards, applySelectors].filter(Boolean).map((sel) => `${sel}{cursor:pointer}`).join('')
      doc.head.appendChild(style)

      const fit = () => {
        const h = Math.ceil(doc.body.getBoundingClientRect().height)
        if (h > 0) setHeight((prev) => (Math.abs(prev - h) > 1 ? h : prev))
      }
      const ro = new ResizeObserver(fit)
      ro.observe(doc.body)
      fit()

      const onClick = (e: MouseEvent) => {
        const target = e.target as Element | null
        const card = planCards ? target?.closest?.(planCards) : null
        if (card) {
          e.preventDefault()
          applyRef.current([...doc.querySelectorAll(planCards!)].indexOf(card))
          return
        }
        if (applySelectors && target?.closest?.(applySelectors)) {
          e.preventDefault()
          e.stopPropagation()
          applyRef.current()
          return
        }
        const a = target?.closest?.('a')
        if (!a) return
        const href = a.getAttribute('href') ?? ''
        if (a.classList.contains('cta') || href === '#apply' || (applyHrefs ?? []).includes(href)) {
          e.preventDefault()
          e.stopPropagation() // 랜딩 자체의 #apply 스크롤 동작은 막는다
          applyRef.current()
        }
      }
      doc.addEventListener('click', onClick, true)
      off = () => { ro.disconnect(); doc.removeEventListener('click', onClick, true) }
      setLoaded((n) => n + 1)
    }

    frame.addEventListener('load', mount)
    if (frame.contentDocument?.readyState === 'complete' && frame.contentDocument.body?.childElementCount) mount()
    return () => { frame.removeEventListener('load', mount); off?.() }
  }, [src, applyHrefs, planCards, applySelectors])

  // 신청자 수 숫자 넣기 — 랜딩이 다시 읽혀도(loaded) 다시 넣는다
  useEffect(() => {
    const doc = ref.current?.contentDocument
    if (!doc || !countSelector || count == null) return
    const text = count.toLocaleString()
    doc.querySelectorAll(countSelector).forEach((el) => { if (el.textContent !== text) el.textContent = text })
  }, [countSelector, count, loaded])

  return (
    <iframe ref={ref} src={`${src}?embed=1`} title={title} data-lp-embed="1" scrolling="no"
      className="w-full border-0 block" style={{ height }} />
  )
}
