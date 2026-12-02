/** 상세 이미지 위에 덮어 쓸 숫자 — box 는 원본 이미지 픽셀 기준 [왼쪽, 위, 너비, 높이] */
export interface LandingOverlay { box: [number, number, number, number]; text: string }

/**
 * 상세 이미지 링크 칸의 '#count:x,y,w,h' → 그 자리에 '지금 N명 신청 중' 숫자를 덮는다.
 * 예: #count:519,1732,52,48 (원본 이미지 픽셀). 형식이 틀리면 null.
 */
export function parseCountLink(link: string): LandingOverlay['box'] | null {
  const m = link.trim().match(/^#count:\s*(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)\s*$/)
  if (!m) return null
  const box = m.slice(1, 5).map(Number) as LandingOverlay['box']
  return box[2] > 0 && box[3] > 0 ? box : null
}
