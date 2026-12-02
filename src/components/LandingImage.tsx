import { useState, type SyntheticEvent } from 'react'
import { r2Proxy } from '../lib/image'
import type { LandingOverlay } from '../lib/landingOverlay'

// 강의·전자책 상세의 긴 랜딩 이미지(여러 장, 장당 최대 2MB 대 GIF 포함).
// 첫 장만 바로 받고 나머지는 화면에 가까워질 때 받는다(loading=lazy).
// 아직 안 받은 이미지는 높이가 0이라 전부 화면 근처로 몰려 결국 다 받아버리므로, 받기 전까지 임시 높이를 두고
// 받으면 원래 높이로 돌린다. (10/14 129 상세: 15장 15.2MB 를 처음에 한꺼번에 받던 문제)
export default function LandingImage({ src: rawSrc, alt, eager, overlay }: { src: string; alt: string; eager?: boolean; overlay?: LandingOverlay }) {
  const src = r2Proxy(rawSrc)
  const [size, setSize] = useState<{ w: number; h: number } | null>(null)
  const done = (e: SyntheticEvent<HTMLImageElement>) => {
    const el = e.currentTarget
    if (!eager) el.style.minHeight = ''
    if (overlay && el.naturalWidth > 0) setSize({ w: el.naturalWidth, h: el.naturalHeight })
  }
  const img = eager
    ? <img src={src} alt={alt} className="w-full block" fetchPriority="high" decoding="async" onLoad={overlay ? done : undefined} />
    : (
      <img
        src={src}
        alt={alt}
        className="w-full block"
        loading="lazy"
        decoding="async"
        style={{ minHeight: '60vh' }}
        onLoad={done}
        onError={done}
      />
    )
  if (!overlay) return img
  return (
    <div className="relative" style={{ containerType: 'inline-size' }}>
      {img}
      {size && overlay.text && <CountBox overlay={overlay} size={size} />}
    </div>
  )
}

function CountBox({ overlay, size }: { overlay: LandingOverlay; size: { w: number; h: number } }) {
  const [x, y, w, h] = overlay.box
  // 글자 폭(em) 어림: 숫자 0.6 · 쉼표 0.3 + 좌우 여백 0.5
  const digits = overlay.text.replace(/[^0-9]/g, '').length
  const em = digits * 0.6 + (overlay.text.length - digits) * 0.3 + 0.5
  // 숫자가 길면 칸을 양옆으로 최대 너비의 40%까지 넓히고(칸 옆 여백), 그래도 넘치면 글자를 줄인다. 단위는 원본 이미지 픽셀.
  const maxW = w * 1.4
  const font = Math.min(h * 0.62, maxW / em)
  const boxW = Math.min(maxW, Math.max(w, font * em))
  const left = x - (boxW - w) / 2
  const pct = (v: number, total: number) => `${(v / total) * 100}%`
  return (
    <span
      aria-hidden="true"
      className="absolute flex items-center justify-center pointer-events-none select-none"
      style={{
        left: pct(left, size.w), top: pct(y, size.h), width: pct(boxW, size.w), height: pct(h, size.h),
        background: '#1d1d1d', color: '#FDE466', fontWeight: 800, lineHeight: 1,
        borderRadius: `${(6 / size.w) * 100}cqw`, fontSize: `${(font / size.w) * 100}cqw`,
        fontVariantNumeric: 'tabular-nums', letterSpacing: '-0.02em',
      }}
    >
      {overlay.text}
    </span>
  )
}
