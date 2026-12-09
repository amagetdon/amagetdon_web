import type { Coupon } from '../types'

// 강의별 할인액 쿠폰: course_discounts = { "강의id": 할인액(원) }.
// 값이 있으면 그 강의들에만 쓸 수 있고, 강의마다 정해 둔 금액만큼 깎는다(discount_type·discount_value 는 무시).
// 같은 계산이 purchase_with_points(SQL)·confirm-payment(결제 서버)에도 있다 — 바꿀 때 셋 다 같이.
export function courseDiscountMap(c: Pick<Coupon, 'course_discounts'>): Record<string, number> | null {
  const m = c.course_discounts
  if (!m || typeof m !== 'object' || Object.keys(m).length === 0) return null
  return m
}

/** 이 강의 결제 화면에 보여 줄 수 있는 쿠폰인가 */
export function couponAppliesToCourse(c: Coupon, courseId: number): boolean {
  const map = courseDiscountMap(c)
  if (map) return c.applies_to === 'course' && map[String(courseId)] != null
  if (c.applies_to === 'all') return true
  if (c.applies_to === 'course') return c.course_id == null || c.course_id === courseId
  return false
}

/** 쿠폰 할인액. courseId 는 강의 결제일 때만 넘긴다. */
export function couponDiscountFor(c: Coupon | null, price: number, courseId?: number | null): number {
  if (!c || price < (c.min_purchase || 0)) return 0
  const map = courseDiscountMap(c)
  if (map) {
    const v = courseId != null ? Number(map[String(courseId)] ?? 0) : 0
    return Math.max(0, Math.min(v, price))
  }
  if (c.discount_type === 'percent') {
    return Math.min(Math.floor(price * c.discount_value / 100), c.max_discount || Infinity, price)
  }
  return Math.min(c.discount_value, price)
}

/** 쿠폰 할인 표시 문구 (배너·목록용) */
export function couponValueLabel(c: Coupon): string {
  const map = courseDiscountMap(c)
  if (map) {
    const vals = Object.values(map).map(Number).filter((n) => n > 0)
    if (vals.length === 0) return '0원'
    const lo = Math.min(...vals), hi = Math.max(...vals)
    return lo === hi ? `${lo.toLocaleString()}원` : `최대 ${hi.toLocaleString()}원`
  }
  return c.discount_type === 'percent' ? `${c.discount_value}%` : `${c.discount_value.toLocaleString()}원`
}
