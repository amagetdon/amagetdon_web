import { logPaymentAttempt, logPaymentError } from '../lib/paymentAttempts'
import { useState, useEffect, useMemo, useRef, Fragment, lazy, Suspense } from 'react'
import { useParams, useSearchParams, useNavigate, Link } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { useCourse } from '../hooks/useCourses'
import { useAuth } from '../contexts/AuthContext'
import { purchaseService } from '../services/purchaseService'
import { Dialog, Transition } from '@headlessui/react'
import VideoEmbed from '../components/VideoEmbed'
import CourseReviewSection from '../components/CourseReviewSection'
import SeoHead from '../components/SeoHead'
import toast from 'react-hot-toast'
import { couponService } from '../services/couponService'
import { webhookService } from '../services/webhookService'
import { webhookScheduleService } from '../services/webhookScheduleService'
import { landingCategoryService } from '../services/landingCategoryService'
import GuestSignupModal from '../components/GuestSignupModal'
import AfterPurchaseLinkModal from '../components/AfterPurchaseLinkModal'
import LandingImage from '../components/LandingImage'
import { parseCountLink } from '../lib/landingOverlay'
import { usePrefetchLandingImages } from '../hooks/usePrefetchLandingImages'
import { isLandingDoc } from '../lib/landingTemplate/guard'
import { STATIC_LANDINGS, staticLandingSlug, isSecretLanding } from '../lib/staticLandings'
import { setChromeHidden } from '../lib/chrome'
import CouponSelector from '../components/CouponSelector'
import PlanPicker from '../components/PlanPicker'
import { planPrice, planSoldOut, type CoursePlanOption } from '../lib/coursePlans'
import { loadTossPayments } from '@tosspayments/tosspayments-sdk'
import { paymentService } from '../services/paymentService'
import { supabase } from '../lib/supabase'
import type { Coupon } from '../types'
import { textToHtml } from '../utils/richText'
import { useClosedAccessGuard, useRedirectIfClosed } from '../hooks/useClosedAccessGuard'
import { trackViewItem, trackFreeEnroll, trackBeginCheckout, trackPurchase, trackOpenChatJoin, buildContentId, courseCategoryLabel } from '../lib/tracking'
import { logOpenChat } from '../lib/openchatLog'
import { r2Proxy } from '../lib/image'
import { isUpcomingLive } from '../lib/liveCalendar'
import { usePromoSettings, displaySeats, formatLong } from '../lib/promoSettings'
import PromoTopBanner from '../components/PromoTopBanner'
import { ScheduleBlock, PromoCountdownBlock, SeatsBadge, PriceCard, ACCENT } from '../components/ApplyCardParts'
import { detectInAppBrowser, openExternalBrowser } from '../lib/inAppBrowser'
import { rememberPostLogin, takePostLoginAction } from '../lib/postLogin'
import type { CourseVariant } from '../lib/courseVariants'

// 템플릿 방식 강의에서만 받는다 (이미지 방식 강의의 첫 화면 용량을 늘리지 않게)
const TemplateLanding = lazy(() => import('../components/TemplateLanding'))
const StaticLandingEmbed = lazy(() => import('../components/StaticLandingEmbed'))

/** 상세 맨 위·맨 아래 면책조항 — 작고 옅게, 본문과 구분되는 자리에 */
function Disclaimer({ text, className = '' }: { text: string; className?: string }) {
  return <p className={`text-[11px] leading-relaxed text-gray-400 break-keep ${className}`}>{text}</p>
}

/** variant: 미노출 랜딩(/c/:slug, lib/courseVariants.ts) — 같은 강의를 제목·면책조항(·이미지 일부)만 바꿔 보여 준다. 신청·집계는 그 강의 그대로 */
function CourseDetailPage({ variant }: { variant?: CourseVariant } = {}) {
  const { id } = useParams()
  const courseId = variant ? variant.courseId : id ? Number(id) : null
  // 신청 카드·상단 배너 설정 — 캐시 없이 바로 읽어 관리자 변경이 즉시 보이게
  const promo = usePromoSettings('course', courseId)
  const applyCard = promo?.apply_card?.enabled ? promo.apply_card : null
  const accent = applyCard?.accent === 'blue' ? 'blue' : 'green'
  const seats = displaySeats(applyCard, courseId ?? 0)
  const { course: serverCourse, loading } = useCourse(courseId)
  const [searchParams] = useSearchParams()
  const isClosed = searchParams.get('closed') === 'true'
  const isPreview = searchParams.get('preview') === '1'

  // 어드민의 "미리보기" 버튼이 localStorage 에 넣어둔 편집 중 데이터.
  // 서버 course 위에 spread overlay 해서 저장하지 않은 변경사항을 화면에 반영한다.
  const previewOverrides = useMemo(() => {
    if (!isPreview || !courseId) return null
    try {
      const raw = localStorage.getItem(`preview_course_${courseId}`)
      if (!raw) return null
      return JSON.parse(raw) as Record<string, unknown>
    } catch {
      return null
    }
  }, [isPreview, courseId])

  const course = useMemo(() => {
    if (!serverCourse) return serverCourse
    if (!previewOverrides) return serverCourse
    return { ...serverCourse, ...previewOverrides } as typeof serverCourse
  }, [serverCourse, previewOverrides])
  useEffect(() => { webhookService.markLandingEntry() }, [])
  // 상세 이미지 — 첫 화면 뒤에 나머지를 위에서부터 미리 받아 둔다(스크롤 시 빈 칸 방지)
  const landingImagesRef = useRef<HTMLDivElement>(null)
  usePrefetchLandingImages(landingImagesRef, course?.landing_image_urls?.join('|'))
  const navigate = useNavigate()
  const { user, profile, refreshProfile, isAdmin, loading: authLoading } = useAuth()
  const { blockIfClosed } = useClosedAccessGuard()

  const [timeLeft, setTimeLeft] = useState({ hours: 0, minutes: 0, seconds: 0 })
  const [owned, setOwned] = useState(false)
  const [ownershipLoading, setOwnershipLoading] = useState(true)
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [purchasing, setPurchasing] = useState(false)
  // 정원 / 관련 강의 — React Query 로 dedup + 캐싱
  type RelatedCourse = { id: number; title: string; thumbnail_url: string | null; sale_price: number | null; original_price: number | null; course_type: string; enrollment_deadline: string | null }
  const [myCoupons, setMyCoupons] = useState<Coupon[]>([])
  const [selectedCoupon, setSelectedCoupon] = useState<Coupon | null>(null)
  const [payMethod, setPayMethod] = useState<'points' | 'toss'>('toss')
  const [tossLoading, setTossLoading] = useState(false)

  // 랜딩 페이지(?from=slug) 를 통해 진입한 경우, 해당 랜딩의 비회원 구매 허용 여부 체크
  const fromSlug = searchParams.get('from')
  const [guestPurchaseAllowed, setGuestPurchaseAllowed] = useState(false)
  const [guestModalOpen, setGuestModalOpen] = useState(false)
  // 비회원 가입 직후 user/profile state 가 업데이트되면 자동으로 구매 플로우 진행
  const [pendingAutoPurchase, setPendingAutoPurchase] = useState(false)
  // 구매 직후 안내 링크 (오픈채팅방 등) 카운트다운 모달
  const [afterPurchaseLink, setAfterPurchaseLink] = useState<string | null>(null)
  // 지금 N명 신청 중 — 세션스토리지 캐싱 + 새로고침시 변동폭 적용
  const [applicantCount, setApplicantCount] = useState<number | null>(null)
  const [applicantsModalOpen, setApplicantsModalOpen] = useState(false)
  // 모바일 하단 고정 CTA — 카드 안의 신청 버튼이 스크롤로 화면을 벗어나면 노출한다.
  const ctaRef = useRef<HTMLDivElement>(null)
  const [showStickyCta, setShowStickyCta] = useState(false)
  useEffect(() => {
    const el = ctaRef.current
    if (!el) return
    const observer = new IntersectionObserver(
      ([entry]) => setShowStickyCta(!entry.isIntersecting),
      { threshold: 0 },
    )
    observer.observe(el)
    return () => observer.disconnect()
  }, [course])
  // ViewContent(view_item) 전환 이벤트 — 강의별 1회만 발화
  const viewItemFiredRef = useRef<number | null>(null)
  // content_subcategory 용 랜딩 카테고리명(주제 분류) + 조회 완료된 강의 id.
  // name 과 resolvedFor 를 한 객체로 묶어 원자적으로 갱신 — 강의 A→B 이동 시 이전 강의의
  // 카테고리로 view_item 이 잘못 발화되는 stale 문제를 방지한다.
  const [landingInfo, setLandingInfo] = useState<{ name: string | null; resolvedFor: number | null }>({ name: null, resolvedFor: null })

  // 가짜 신청자 목록 — courseId 시드 기반 deterministic
  const fakeApplicants = useMemo(() => {
    if (!course) return []
    const surnames = ['김', '이', '박', '최', '정', '강', '조', '윤', '장', '임', '한', '오', '서', '신', '권', '황', '안', '송', '류', '전', '홍', '고', '문', '양', '손', '배', '백', '허', '유', '남']
    const domains = ['naver.com', 'gmail.com', 'kakao.com']
    const formats: ('phone' | 'email')[] = ['phone', 'email']
    let s = (course.id * 9301 + 49297) >>> 0
    const next = () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296 }
    const items: { display: string; sub: string; timeAgo: string }[] = []
    for (let i = 0; i < 30; i++) {
      const surname = surnames[Math.floor(next() * surnames.length)]
      const fmt = formats[Math.floor(next() * formats.length)]
      const display = `${surname}**`
      const sub = fmt === 'phone'
        ? `010-****-${String(Math.floor(next() * 10000)).padStart(4, '0')}`
        : `${String.fromCharCode(97 + Math.floor(next() * 26))}****@${domains[Math.floor(next() * domains.length)]}`
      const minutes = Math.floor(next() * 58) + 1
      const timeAgo = minutes < 60 ? `${minutes}분 전` : `${Math.floor(minutes / 60)}시간 전`
      items.push({ display, sub, timeAgo })
    }
    return items
  }, [course])

  useEffect(() => {
    if (!course) { setApplicantCount(null); return }
    const baseInitial = course.applicants_initial
    if (baseInitial == null || baseInitial < 0) {
      setApplicantCount(null); return
    }
    const dailyGrowth = Math.max(0, course.applicants_daily_growth ?? 0)
    let growth = 0
    if (dailyGrowth > 0) {
      const baseDateStr = course.enrollment_start || course.created_at
      const baseMs = baseDateStr ? new Date(baseDateStr).getTime() : NaN
      if (Number.isFinite(baseMs)) {
        const hoursElapsed = Math.max(0, Math.floor((Date.now() - baseMs) / 3600000))
        // 매일 증가량을 24시간으로 분할 → 시간 단위로 점진 증가
        growth = Math.floor((hoursElapsed * dailyGrowth) / 24)
      }
    }
    // 매일 증가량(시간 경과)으로만 상승하는 기준값. 새로고침 변동은 이 값 주변에서 흔들 뿐 누적되지 않는다.
    const base = baseInitial + growth
    const step = Math.min(3, Math.max(1, course.applicants_refresh_step ?? 1))
    const randInt = (lo: number, hi: number) => Math.floor(Math.random() * (hi - lo + 1)) + lo
    // 매번 base ±step 범위에서 새로 흔든다 — 이전 값을 누적하지 않으므로 새로고침을 반복해도 불어나지 않는다.
    setApplicantCount(Math.max(1, base + randInt(-step, step)))
  }, [course])

  useEffect(() => {
    // 강의 자체가 비회원 구매 허용이면 랜딩 진입 여부와 무관하게 허용한다.
    if (course?.allow_guest_purchase) { setGuestPurchaseAllowed(true); return }
    if (!fromSlug) { setGuestPurchaseAllowed(false); return }
    let cancelled = false
    landingCategoryService.getBySlug(fromSlug).then((cat) => {
      if (cancelled) return
      setGuestPurchaseAllowed(!!cat?.allow_guest_purchase)
    }).catch(() => setGuestPurchaseAllowed(false))
    return () => { cancelled = true }
  }, [fromSlug, course?.allow_guest_purchase])

  // 마감된 강의 직접 URL 접근 차단 — 어드민/미리보기/이미 보유한 사용자는 우회
  useRedirectIfClosed({
    kind: 'course',
    deadline: course?.enrollment_deadline,
    fallback: course?.course_type === 'premium' ? '/academy/premium' : '/academy/free',
    active: !loading && !!course && !ownershipLoading && !owned && !isAdmin && !isPreview,
  })

  useEffect(() => {
    if (!course?.enrollment_deadline || isClosed) return

    const deadline = new Date(course.enrollment_deadline).getTime()

    const updateTimer = () => {
      const now = Date.now()
      const diff = deadline - now
      if (diff <= 0) {
        setTimeLeft({ hours: 0, minutes: 0, seconds: 0 })
        return
      }
      const hours = Math.floor(diff / 3600000)
      const minutes = Math.floor((diff % 3600000) / 60000)
      const seconds = Math.floor((diff % 60000) / 1000)
      setTimeLeft({ hours, minutes, seconds })
    }

    updateTimer()
    const interval = setInterval(updateTimer, 1000)
    return () => clearInterval(interval)
  }, [course?.enrollment_deadline, isClosed])

  useEffect(() => {
    setOwned(false)
    setOwnershipLoading(true)
    if (!user || !courseId) {
      setOwnershipLoading(false)
      return
    }
    const checkOwned = async () => {
      try {
        const result = await purchaseService.checkCourseEnrollment(user.id, courseId)
        setOwned(result)
      } catch {
        setOwned(false)
      } finally {
        setOwnershipLoading(false)
      }
    }
    checkOwned()
  }, [user, courseId])

  useEffect(() => {
    if (!user) return
    couponService.getUsableCoupons(user.id).then(setMyCoupons).catch(() => {})
  }, [user])

  // 정원 (현재 구매자 수)
  const enrollmentQ = useQuery<number>({
    queryKey: ['course-enrollment-count', courseId],
    queryFn: async () => {
      if (!courseId) return 0
      const { count } = await supabase.from('purchases').select('id', { count: 'exact', head: true }).eq('course_id', courseId)
      return count ?? 0
    },
    enabled: courseId != null,
  })
  const enrollmentCount = enrollmentQ.data ?? 0

  // 플랜 옵션 (베이직·마스터 등). 판매 중인 플랜이 없으면 빈 목록 → 지금과 같은 단일 가격
  const plansQ = useQuery<CoursePlanOption[]>({
    queryKey: ['course-plans', courseId],
    queryFn: async () => {
      if (!courseId) return []
      const [{ data, error }, { data: counts }] = await Promise.all([
        supabase.from('course_plans' as never)
          .select('id, name, description, original_price, sale_price, installment_months, max_enrollments')
          .eq('course_id', courseId).eq('is_active', true)
          .order('sort_order').order('id'),
        supabase.rpc('get_course_plan_counts' as never, { p_course_id: courseId } as never),
      ])
      if (error) return []
      const sold = new Map(((counts ?? []) as { plan_id: number; sold: number }[]).map((c) => [c.plan_id, Number(c.sold)]))
      return ((data ?? []) as Omit<CoursePlanOption, 'sold'>[]).map((p) => ({ ...p, sold: sold.get(p.id) ?? 0 }))
    },
    enabled: courseId != null,
  })
  const plans = useMemo(() => plansQ.data ?? [], [plansQ.data])
  const [pickedPlanId, setPickedPlanId] = useState<number | null>(null)
  // 고른 플랜이 없거나 마감이면 첫 번째 판매 가능한 플랜
  const selectedPlan = plans.find((p) => p.id === pickedPlanId && !planSoldOut(p)) ?? plans.find((p) => !planSoldOut(p)) ?? null
  const allPlansSoldOut = plans.length > 0 && plans.every(planSoldOut)

  // 관련 강의
  const relatedIds = course?.related_course_ids ?? []
  const relatedQ = useQuery<RelatedCourse[]>({
    queryKey: ['related-courses', courseId, relatedIds.join(',')],
    queryFn: async () => {
      if (relatedIds.length === 0) return []
      const nowIso = new Date().toISOString()
      const { data } = await supabase
        .from('courses')
        .select('id, title, thumbnail_url, sale_price, original_price, course_type, enrollment_deadline')
        .in('id', relatedIds)
        .eq('is_published', true)
        .or(`enrollment_start.is.null,enrollment_start.lte.${nowIso}`)
      return (data ?? []) as RelatedCourse[]
    },
    enabled: relatedIds.length > 0,
  })
  const relatedCourses = relatedQ.data ?? []

  // 시크릿 화면(받은 HTML 랜딩 설정 secret) — 사이트 헤더·푸터·상담 버튼·탭 아이콘을 숨겨 아마겟돈 클래스가 드러나지 않게 한다
  const secret = !!course && isSecretLanding(course.landing_mode, course.landing_doc)
  useEffect(() => {
    if (!secret) return
    setChromeHidden(true)
    const icons = [...document.querySelectorAll<HTMLLinkElement>('link[rel~="icon"]')]
    const prev = icons.map((l) => l.href)
    icons.forEach((l) => { l.href = 'data:,' })
    return () => {
      setChromeHidden(false)
      icons.forEach((l, i) => { l.href = prev[i] })
    }
  }, [secret])

  const hasDeadline = !!course?.enrollment_deadline
  const isExpired = isClosed || (hasDeadline && timeLeft.hours === 0 && timeLeft.minutes === 0 && timeLeft.seconds === 0)
  // 'N일 N시간 N분' / 'N시간 N분 N초' / 'N분 N초' (10/16: 189:29:53 같은 표기 금지)
  const countdownText = isExpired ? '마감' : formatLong(((timeLeft.hours * 60 + timeLeft.minutes) * 60 + timeLeft.seconds) * 1000)

  const isFree = course?.course_type === 'free'
  const isPreAlert = course?.course_type === 'pre_alert'
  const now = Date.now()
  const discountActive = !!course && !isFree && (
    !course.discount_start && !course.discount_end ? true :
    (!course.discount_start || new Date(course.discount_start).getTime() <= now) &&
    (!course.discount_end || new Date(course.discount_end).getTime() > now)
  )
  // 가격 기준: 플랜 강의는 고른 플랜, 아니면 강의 가격
  const priceSrc: { original_price: number | null; sale_price: number | null } | null = selectedPlan ?? course ?? null
  const isExplicitlyFree = isFree || (selectedPlan ? planPrice(selectedPlan, discountActive) === 0 : course?.sale_price === 0)
  const displayedPrice = isExplicitlyFree ? 0
    : selectedPlan ? planPrice(selectedPlan, discountActive)
    : discountActive && course?.sale_price != null && course.sale_price > 0 ? course.sale_price
    : course?.original_price ?? 0
  const price = displayedPrice
  // 할부 표시 개월수 (0 이면 할부 미표시 — 원가 그대로)
  const installmentMonths = Math.max(0, (selectedPlan ? selectedPlan.installment_months : course?.installment_months) ?? 0)
  // 할부 개월수가 있으면 "월 N원"으로, 없으면 일시불 금액으로 표기 (실제 결제 금액은 항상 일시불)
  const fmtMonthly = (won: number) =>
    installmentMonths > 0
      ? `월 ${Math.round(won / installmentMonths).toLocaleString()}원`
      : `${won.toLocaleString()}원`
  const couponDiscount = selectedCoupon && price >= (selectedCoupon.min_purchase || 0)
    ? selectedCoupon.discount_type === 'percent'
      ? Math.min(
          Math.floor(price * selectedCoupon.discount_value / 100),
          selectedCoupon.max_discount || Infinity,
          price
        )
      : Math.min(selectedCoupon.discount_value, price)
    : 0
  const finalPrice = Math.max(0, price - couponDiscount)

  // content_subcategory(랜딩 카테고리명) 조회 — 대표(landing_category_id) 우선, 없으면 첫 번째.
  // 조회가 끝나면 name 과 resolvedFor(=강의 id)를 함께 set 해, view_item 이 항상 해당 강의의 값으로만 발화되게 한다.
  useEffect(() => {
    if (!course) return
    const courseId = course.id
    const catId = course.landing_category_id ?? course.landing_category_ids?.[0] ?? null
    if (catId == null) { setLandingInfo({ name: null, resolvedFor: courseId }); return }
    let cancelled = false
    landingCategoryService.getPublished()
      .then((cats) => { if (!cancelled) setLandingInfo({ name: cats.find((c) => c.id === catId)?.name ?? null, resolvedFor: courseId }) })
      .catch(() => { if (!cancelled) setLandingInfo({ name: null, resolvedFor: courseId }) })
    return () => { cancelled = true }
  }, [course])

  // ViewContent — 강의 상세 진입 시 1회 (전환이벤트설계서 #2). 현재 강의의 subcategory 확정 후에만 발화.
  useEffect(() => {
    if (!course || landingInfo.resolvedFor !== course.id || viewItemFiredRef.current === course.id) return
    viewItemFiredRef.current = course.id
    trackViewItem({
      contentId: buildContentId('course', course.id),
      contentName: course.title,
      contentCategory: courseCategoryLabel(course.course_type),
      contentSubcategory: landingInfo.name,
      instructorName: course.instructor?.name ?? null,
      value: displayedPrice,
      user: { email: profile?.email, phone: profile?.phone },
    })
  }, [course, landingInfo, displayedPrice, profile?.email, profile?.phone])

  const handlePurchaseClick = () => {
    if (!user) {
      // 비회원 구매 허용 랜딩을 통해 진입한 경우 간편가입 모달 오픈 (인앱 브라우저에서도 정상 동작)
      if (guestPurchaseAllowed) {
        setGuestModalOpen(true)
        return
      }
      // 안드로이드 인앱 브라우저(인스타/페북)면 카카오 로그인이 막히므로, 강의 URL+UTM 을
      // 보존한 채 크롬으로 자동 전환한다. 크롬에서는 ?ext_act=purchase 를 보고 신청을 바로 이어서 한다(아래 extResume).
      // iOS 는 강제 전환 불가(Safari 열기 주소도 인스타에서 막힘) — 기존 로그인 흐름(아래)으로 진행한다.
      const inApp = detectInAppBrowser()
      if (inApp.isInApp && inApp.isAndroid) {
        openExternalBrowser({ params: { ext_act: 'purchase' } })
        return
      }
      // 로그인(가입·회원정보 입력 포함)을 마치면 이 강의로 돌아와 신청을 이어서 한다 (아래 resume effect)
      rememberPostLogin('purchase')
      navigate('/login')
      return
    }

    // 게스트(간편가입) 유저는 추가 프로필 입력 스킵 — 이름/전화/이메일만으로 구매 가능
    const isGuest = profile?.provider === 'guest'
    if (!isGuest && profile && (!profile.phone || !profile.name || !profile.gender || !profile.birth_date)) {
      toast.error('회원정보를 먼저 입력해주세요.')
      rememberPostLogin('purchase')
      navigate('/mypage')
      return
    }

    if (owned) {
      navigate('/my-classroom')
      return
    }

    if (isFree || isPreAlert) {
      // 사전 알림 신청 강의는 무료강의와 동일한 enrollment 흐름 — 알림톡만 다르게 발송됨.
      handleEnrollFree()
      return
    }

    setConfirmOpen(true)
  }

  const handleAdminGrant = async () => {
    if (!user || !course || !courseId) return
    setPurchasing(true)
    try {
      await purchaseService.enrollFree({ courseId })
      // 관리자 테스트 등록이므로 구매 알림톡 / 예약 발송은 스킵.
      toast.success('관리자 권한으로 강의가 등록되었습니다.')
      setOwned(true)
      if (course.after_purchase_url) {
        setAfterPurchaseLink(course.after_purchase_url)
      }
      await refreshProfile()
    } catch (err) {
      const message = err instanceof Error ? err.message : '등록에 실패했습니다.'
      toast.error(message)
    } finally {
      setPurchasing(false)
    }
  }

  // 비회원 가입이 완료되고 auth state 에 user 가 반영되면 자동으로 구매 진행
  useEffect(() => {
    if (!pendingAutoPurchase) return
    if (!user) return
    setPendingAutoPurchase(false)
    if (owned) {
      navigate('/my-classroom')
      return
    }
    if (isFree || isPreAlert) {
      handleEnrollFree()
    } else {
      setConfirmOpen(true)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingAutoPurchase, user, isFree, isPreAlert, owned])

  // 로그인 전에 '신청'을 눌렀던 사람이 로그인(가입·회원정보 입력 포함)을 마치고 돌아오면 그 신청을 이어서 한다.
  // 무료·사전 알림은 바로 신청 완료, 유료는 결제 확인 창까지 띄운다. 보유 여부는 화면 상태와 별개로 다시 조회한다
  // (로그인 직후엔 보유 확인이 아직 반영 전일 수 있어 중복 신청을 막기 위함).
  const resumeTriedRef = useRef(false)
  useEffect(() => {
    // 랜딩 카테고리 확정 후 실행 — 무료 신청 전환(Lead)에 subcategory 가 빠지지 않게
    if (resumeTriedRef.current || !user || !profile || !course || !courseId || !enrollmentQ.isFetched || landingInfo.resolvedFor !== course.id) return
    resumeTriedRef.current = true
    if (takePostLoginAction() !== 'purchase') return
    const nowMs = Date.now()
    const closed = isClosed || (!!course.enrollment_deadline && new Date(course.enrollment_deadline).getTime() <= nowMs)
    const full = allPlansSoldOut || (course.max_enrollments != null && course.max_enrollments > 0 && enrollmentCount >= course.max_enrollments)
    const notOpen = course.course_type !== 'pre_alert' && !!course.enrollment_start && new Date(course.enrollment_start).getTime() > nowMs
    if (course.is_on_sale === false || closed || full || notOpen) return
    purchaseService.checkCourseEnrollment(user.id, courseId)
      .then((has) => {
        if (has) { setOwned(true); toast('이미 신청한 강의입니다.'); return }
        handlePurchaseClick()
      })
      .catch(() => {})
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user, profile, course, courseId, enrollmentQ.isFetched, landingInfo])

  // 앱 안 브라우저(인스타 등)에서 '신청'을 누르고 크롬·Safari 로 넘어온 경우(?ext_act=purchase) — 그 신청을 이어서 한다.
  // 주소에서 표시를 지우고 '로그인 후 이어서 신청'으로 기억 → 로그인돼 있으면 위 resume effect 가 바로 신청,
  // 로그인 전이면 아래에서 로그인 화면(비회원 신청 허용 강의는 간편 신청 창)으로 보낸다.
  const [extResume] = useState(() => {
    try {
      const p = new URLSearchParams(window.location.search)
      if (p.get('ext_act') !== 'purchase' || detectInAppBrowser().isInApp) return false
      p.delete('ext_act')
      const clean = window.location.pathname + (p.toString() ? `?${p}` : '')
      window.history.replaceState(window.history.state, '', clean)
      rememberPostLogin('purchase', clean)
      return true
    } catch { return false }
  })
  const extTriedRef = useRef(false)
  useEffect(() => {
    if (!extResume || extTriedRef.current || authLoading || user || !course || landingInfo.resolvedFor !== course.id) return
    extTriedRef.current = true
    if (course.allow_guest_purchase || guestPurchaseAllowed) {
      takePostLoginAction() // 간편 신청 창이 신청까지 이어서 하므로 기억해 둔 건 지운다(중복 신청 방지)
      setGuestModalOpen(true)
      return
    }
    navigate('/login')
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [extResume, authLoading, user, course, landingInfo, guestPurchaseAllowed])


  const handleEnrollFree = async () => {
    if (!user || !course || !courseId) return
    setPurchasing(true)
    try {
      await purchaseService.enrollFree({ courseId })
      // 무료 구매 알림톡 + D-N 예약 알림톡 큐 적재
      // ('purchase' built-in event 는 legacy 라 호출하지 않음 — purchase_free / course_pre_alert custom event 가 대체)
      // 사전 알림 신청 강의는 동일 흐름이지만 알림톡 코드만 별도(course_pre_alert) 로 분기.
      webhookService.fireCustomEvent(isPreAlert ? 'course_pre_alert' : 'purchase_free', {
        course_type: course.course_type,
        price: 0,
        original_price: course.original_price ?? course.sale_price ?? 0,
        type: 'course',
      }, {
        userId: user.id,
        userName: profile?.name || '',
        userPhone: profile?.phone || '',
        userEmail: profile?.email || '',
        title: course.title,
        scope: 'course',
        scopeId: course.id,
      }).catch(() => {})
      webhookScheduleService.enqueueForPurchase({ userId: user.id, userName: profile?.name || '', userPhone: profile?.phone || '', userEmail: profile?.email || '', scope: 'course', scopeId: course.id, courseTitle: course.title }).catch(() => {})
      webhookScheduleService.triggerEnrollmentFullIfReached('course', course.id, enrollmentCount + 1, course.max_enrollments).catch(() => {})
      // Lead — 무료 신청 완료 (전환이벤트설계서 #3)
      trackFreeEnroll({
        orderId: `free_course_${course.id}_${user.id}`,
        contentId: buildContentId('course', course.id),
        contentName: course.title,
        contentCategory: courseCategoryLabel(course.course_type),
        contentSubcategory: landingInfo.name,
        instructorName: course.instructor?.name ?? null,
        user: { email: profile?.email, phone: profile?.phone },
      })
      toast.success('강의가 등록되었습니다!')
      setOwned(true)
      if (course.after_purchase_url) {
        setAfterPurchaseLink(course.after_purchase_url)
      }
      await refreshProfile()
    } catch (err) {
      const message = err instanceof Error ? err.message : '등록에 실패했습니다.'
      toast.error(message)
    } finally {
      setPurchasing(false)
    }
  }

  const handleConfirmPurchase = async () => {
    if (!user || !course || !courseId || !profile) return
    setPurchasing(true)
    try {
      await purchaseService.purchaseWithPoints({ courseId }, selectedCoupon?.id, selectedPlan?.id ?? null)
      // 쿠폰 사용 처리는 서버(purchase_with_points)가 함께 수행
      // 무료/유료 분기 알림톡 (course_type 기준 — 쿠폰으로 0원 결제도 premium은 유료로 분류)
      // ('purchase' built-in event 는 더 이상 호출하지 않음 — purchase_free/premium custom event 가 대체)
      webhookService.fireCustomEvent(course.course_type === 'free' ? 'purchase_free' : 'purchase_premium', {
        course_type: course.course_type,
        price: finalPrice,
        original_price: course.original_price ?? course.sale_price ?? 0,
        type: 'course',
      }, {
        userId: user.id,
        userName: profile.name || '',
        userPhone: profile.phone || '',
        userEmail: profile.email || '',
        title: course.title,
        scope: 'course',
        scopeId: course.id,
      }).catch(() => {})
      webhookScheduleService.enqueueForPurchase({ userId: user.id, userName: profile.name || '', userPhone: profile.phone || '', userEmail: profile.email || '', scope: 'course', scopeId: course.id, courseTitle: course.title }).catch(() => {})
      // 정원 도달 시 enrollment_full 자동 트리거
      webhookScheduleService.triggerEnrollmentFullIfReached('course', course.id, enrollmentCount + 1, course.max_enrollments).catch(() => {})
      // 포인트(또는 쿠폰 0원) 결제 완료 — 금액 기준으로 Purchase / Lead 분기 (전환이벤트설계서 #7 / #3)
      {
        const orderId = `points_course_${course.id}_${user.id}`
        const contentId = buildContentId('course', course.id)
        const contentCategory = courseCategoryLabel(course.course_type)
        const contact = { email: profile.email, phone: profile.phone }
        if (finalPrice > 0) {
          trackPurchase({
            orderId,
            contentId,
            contentName: course.title,
            contentCategory,
            contentSubcategory: landingInfo.name,
            instructorName: course.instructor?.name ?? null,
            value: finalPrice,
            coupon: selectedCoupon?.code ?? '',
            user: contact,
          })
        } else {
          trackFreeEnroll({
            orderId,
            contentId,
            contentName: course.title,
            contentCategory,
            contentSubcategory: landingInfo.name,
            instructorName: course.instructor?.name ?? null,
            user: contact,
          })
        }
      }
      toast.success('강의를 구매했습니다!')
      setOwned(true)
      setConfirmOpen(false)
      setSelectedCoupon(null)
      if (course.after_purchase_url) {
        setAfterPurchaseLink(course.after_purchase_url)
      }
      await refreshProfile()
    } catch (err) {
      const message = err instanceof Error ? err.message : '구매에 실패했습니다.'
      toast.error(message)
    } finally {
      setPurchasing(false)
    }
  }

  const handleTossPayment = async (courseIdVal: number, title: string, price: number) => {
    // 결제창 기록용(결제 흐름에는 관여하지 않음)
    let attempt: { kind: 'course'; productId: number; orderId: string; amount: number } | null = null
    try {
      setTossLoading(true)
      const clientKey = await paymentService.getClientKey()
      if (!clientKey) {
        toast.error('결제 설정이 완료되지 않았습니다.')
        return
      }
      const tossPayments = await loadTossPayments(clientKey)
      const payment = tossPayments.payment({ customerKey: user!.id })
      const orderId = paymentService.generateOrderId() + `_course_${courseIdVal}`
      // 결제 완료 화면 → 서버 확인으로 넘길 값 (쿠폰·플랜). 서버가 금액을 다시 계산한다
      const successQs = new URLSearchParams()
      if (selectedCoupon && couponDiscount > 0) successQs.set('coupon', String(selectedCoupon.id))
      if (selectedPlan) successQs.set('plan', String(selectedPlan.id))

      // InitiateCheckout — 결제창 호출 직전 (전환이벤트설계서 #6)
      trackBeginCheckout({
        orderId,
        contentId: buildContentId('course', courseIdVal),
        contentName: title,
        contentCategory: courseCategoryLabel(course?.course_type),
        contentSubcategory: landingInfo.name,
        instructorName: course?.instructor?.name ?? null,
        value: price,
        user: { email: profile?.email, phone: profile?.phone },
      })

      setConfirmOpen(false)
      attempt = { kind: 'course', productId: courseIdVal, orderId, amount: price }
      logPaymentAttempt('open', attempt)
      await payment.requestPayment({
        method: 'CARD',
        amount: { currency: 'KRW', value: price },
        orderId,
        orderName: selectedPlan ? `${title} (${selectedPlan.name})` : title,
        successUrl: `${window.location.origin}/payment/success${successQs.toString() ? `?${successQs}` : ''}`,
        failUrl: `${window.location.origin}/payment/fail`,
        customerEmail: profile?.email || undefined,
        customerName: profile?.name || undefined,
        customerMobilePhone: profile?.phone?.replace(/-/g, '') || undefined,
      })
    } catch (err) {
      if (attempt) logPaymentError(err, attempt)
      if (err instanceof Error && err.message.includes('사용자가')) return
      toast.error('결제 요청에 실패했습니다.')
    } finally {
      setTossLoading(false)
    }
  }

  if (loading) {
    return (
      <section className="w-full bg-white py-10">
        <div className="max-w-[1200px] mx-auto px-5 animate-pulse">
          <div className="flex gap-8 max-md:flex-col">
            <div className="flex-1">
              <div className="bg-gray-200 rounded-xl h-[300px]" />
              <div className="bg-gray-200 rounded-xl h-[600px] mt-6" />
            </div>
            <div className="w-[340px] space-y-4">
              <div className="h-4 bg-gray-200 rounded w-24" />
              <div className="h-6 bg-gray-200 rounded w-full" />
              <div className="h-4 bg-gray-200 rounded w-full" />
            </div>
          </div>
        </div>
      </section>
    )
  }

  if (!course) {
    return (
      <section className="w-full bg-white py-10">
        <div className="max-w-[1200px] mx-auto px-5 text-center text-gray-500 py-20">
          강의 정보를 찾을 수 없습니다.
        </div>
      </section>
    )
  }

  // 사전 알림 신청 강의는 enrollment_start 가 미래여도 정상 진입을 허용 — 의도가 '오픈 전 강의에 대한 신청 받기'.
  const notYetOpen = course.enrollment_start && course.course_type !== 'pre_alert'
    ? new Date(course.enrollment_start).getTime() > Date.now()
    : false
  if (notYetOpen && !isAdmin) {
    return (
      <section className="w-full bg-white py-10">
        <div className="max-w-[1200px] mx-auto px-5 text-center py-20">
          <h1 className="text-2xl font-bold text-gray-900 mb-3">아직 오픈되지 않은 강의입니다</h1>
          <p className="text-sm text-gray-500">
            오픈일시: {new Date(course.enrollment_start as string).toLocaleString('ko-KR', { timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false })}
          </p>
        </div>
      </section>
    )
  }

  // 상세 이미지 속 신청 버튼 그림(#apply) — 아래 신청 버튼과 같은 조건: 판매 준비 중·정원 마감·모집 마감이면 신청하지 않는다
  const applyFromImage = () => {
    if (!course || ownershipLoading) return
    const full = allPlansSoldOut || (course.max_enrollments != null && course.max_enrollments > 0 && enrollmentCount >= course.max_enrollments)
    if (!owned && (course.is_on_sale === false || full || isExpired)) {
      toast('지금은 신청할 수 없는 강의예요.')
      return
    }
    handlePurchaseClick()
  }

  const renderActionButton = () => {
    if (course && course.is_on_sale === false && !owned) {
      return (
        <button disabled className="w-full py-4 bg-gray-300 text-white font-bold text-center rounded-xl mt-4 cursor-not-allowed">
          판매 준비 중
        </button>
      )
    }

    if (course && (allPlansSoldOut || (course.max_enrollments != null && course.max_enrollments > 0 && enrollmentCount >= course.max_enrollments)) && !owned) {
      return (
        <button disabled className="w-full py-4 bg-gray-900 text-white font-bold text-center rounded-xl mt-4 cursor-not-allowed">
          정원 마감
        </button>
      )
    }

    if (isExpired && !owned) {
      return (
        <button className="w-full py-4 bg-gray-900 text-white font-bold text-center rounded-xl mt-4 cursor-pointer">
          모집 마감
        </button>
      )
    }

    if (ownershipLoading) {
      return (
        <button disabled className="w-full py-4 bg-gray-300 text-white font-bold text-center rounded-xl mt-4 cursor-not-allowed">
          확인 중...
        </button>
      )
    }

    if (owned) {
      return (
        <>
          <button
            onClick={() => navigate('/my-classroom')}
            className="w-full py-4 bg-gray-900 text-white font-bold text-center rounded-xl mt-4 cursor-pointer"
          >
            내 강의실로 이동
          </button>
          {course?.after_purchase_url && (
            <a
              href={course.after_purchase_url}
              target="_blank"
              rel="noopener noreferrer"
              onClick={() => {
                // 오픈채팅 입장 — 구매 직후 모달과 같은 전환·기록 (dedupeKey=url 로 세션당 1회 발화, DB 는 최초 1회)
                trackOpenChatJoin({
                  dedupeKey: course.after_purchase_url!,
                  contentId: buildContentId('course', course.id),
                  contentName: course.title,
                  instructorName: course.instructor?.name ?? null,
                  user: { email: profile?.email, phone: profile?.phone },
                })
                logOpenChat(buildContentId('course', course.id), true)
              }}
              className="w-full py-4 bg-[#2ED573] text-white font-bold text-center rounded-xl mt-2 cursor-pointer no-underline flex items-center justify-center gap-1.5 hover:bg-[#25B866] transition-colors"
            >
              <i className="ti ti-message-circle text-base" />
              채팅방 이동하기
            </a>
          )}
        </>
      )
    }

    return (
      <button
        onClick={handlePurchaseClick}
        disabled={purchasing}
        className={applyCard
          ? `w-full py-[18px] ${ACCENT[accent].bg} ${ACCENT[accent].hover} text-white text-[17px] font-extrabold text-center rounded-2xl mt-4 cursor-pointer border-none shadow-lg ${ACCENT[accent].shadow} transition-colors disabled:opacity-50 disabled:cursor-not-allowed`
          : 'w-full py-4 bg-[#2ED573] text-white font-bold text-center rounded-xl mt-4 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed'}
      >
        {purchasing ? '처리 중...' : (applyCard?.button_label?.trim() || (isPreAlert ? '사전 알림 신청하기' : isFree ? '강의 신청하기' : '선착순 마감 전에 신청하기'))}
        {!purchasing && seats != null && <SeatsBadge seats={seats} accent={accent} />}
      </button>
    )
  }

  const shownTitle = variant?.title ?? course.title
  return (
    <>
      {isPreview && previewOverrides && (
        <div className="sticky top-0 z-50 w-full bg-[#2ED573] text-white py-2 px-4 text-center text-sm font-bold shadow">
          <i className="ti ti-eye mr-1" />
          미리보기 모드 — 저장하지 않은 편집 상태입니다. 실제 화면과 다를 수 있어요.
        </div>
      )}
      {!secret && <PromoTopBanner settings={promo?.top_banner} />}
      <SeoHead override={{
        title: variant ? variant.title : course.seo?.title || course.title,
        description: variant ? variant.description : course.seo?.description || undefined,
        keywords: course.seo?.keywords || undefined,
        author: course.seo?.author || undefined,
        ogTitle: variant ? variant.title : course.seo?.ogTitle,
        ogDescription: variant ? variant.description : course.seo?.ogDescription,
        ogImage: course.seo?.ogImage || course.thumbnail_url || undefined,
        twitterTitle: variant ? variant.title : course.seo?.twitterTitle,
        twitterDescription: variant ? variant.description : course.seo?.twitterDescription,
        twitterImage: course.seo?.twitterImage || course.thumbnail_url || undefined,
      }} />
      <section className="w-full bg-white py-10">
        <div className="max-w-[1200px] mx-auto px-5">
          <div className="grid grid-cols-[1fr_340px] gap-x-8 max-md:grid-cols-1 max-md:gap-y-6">
            <div className="md:col-start-1 md:row-start-1 min-w-0 max-md:order-1">
              {course.video_url ? (
                <VideoEmbed url={course.video_url} className="w-full" />
              ) : course.promo_image_url ? (
                // 맨 위 홍보 이미지는 첫 화면 대표 이미지라 늦게 받지 않고 우선 받는다
                <img src={r2Proxy(course.promo_image_url)} alt={shownTitle} className="w-full rounded-xl block" fetchPriority="high" decoding="async" />
              ) : null}
              {variant?.topDisclaimer && <Disclaimer text={variant.topDisclaimer} className="mt-2 font-bold" />}
            </div>

            <div className="md:col-start-1 md:row-start-2 min-w-0 max-md:order-3">
              {(() => {
                const hasPromo = !!(course.video_url || course.promo_image_url)
                const urls = ((course.landing_image_urls && course.landing_image_urls.length > 0)
                  ? course.landing_image_urls
                  : (course.landing_image_url ? [course.landing_image_url] : []))
                  .map((u) => variant?.imageReplace?.[u] ?? u)
                const links = course.landing_image_links ?? []
                // 템플릿 방식 — 이미지 대신 섹션 자료로 구성한 페이지. 랜딩 안 신청 버튼은 아래 신청 버튼과 같은 흐름을 탄다.
                if (course.landing_mode === 'template' && isLandingDoc(course.landing_doc)) {
                  return (
                    <div className={`rounded-xl overflow-hidden ${hasPromo ? 'mt-6' : ''}`}>
                      <Suspense fallback={<div className="bg-gray-100 min-h-[600px] animate-pulse" />}>
                        <TemplateLanding doc={course.landing_doc} onApply={applyFromImage} />
                      </Suspense>
                    </div>
                  )
                }
                // 받은 HTML 방식 — 등록된 랜딩 화면을 그대로 넣는다. 랜딩 안 신청 버튼은 아래 신청 버튼과 같은 흐름을 탄다.
                const staticSlug = course.landing_mode !== 'template' ? staticLandingSlug(course.landing_doc) : null
                if (staticSlug) {
                  return (
                    <div className={`rounded-xl overflow-hidden ${hasPromo ? 'mt-6' : ''}`}>
                      <Suspense fallback={<div className="bg-gray-100 min-h-[600px] animate-pulse" />}>
                        <StaticLandingEmbed src={STATIC_LANDINGS[staticSlug].src} title={course.title}
                          applyHrefs={STATIC_LANDINGS[staticSlug].applyHrefs} planCards={STATIC_LANDINGS[staticSlug].planCards}
                          applySelectors={STATIC_LANDINGS[staticSlug].applySelectors} countSelector={STATIC_LANDINGS[staticSlug].countSelector}
                          count={applicantCount}
                          onApply={(i) => { if (i != null && i >= 0 && plans[i]) setPickedPlanId(plans[i].id); applyFromImage() }} />
                      </Suspense>
                    </div>
                  )
                }
                if (urls.length === 0) {
                  return (
                    <div className={`bg-gray-100 rounded-xl min-h-[600px] flex items-center justify-center overflow-hidden ${hasPromo ? 'mt-6' : ''}`}>
                      <span className="text-sm text-gray-400">숏랜딩 및 상세페이지 jpg 가로 800px</span>
                    </div>
                  )
                }
                return (
                  <div ref={landingImagesRef} className={`bg-gray-100 rounded-xl overflow-hidden ${hasPromo ? 'mt-6' : ''}`}>
                    {urls.map((url, idx) => {
                      const key = `${url}-${idx}`
                      const link = (links[idx] || '').trim()
                      // 홍보 영상·이미지가 없으면 첫 장이 첫 화면 대표 이미지 — 그 장만 바로, 나머지는 가까워질 때
                      // #count:x,y,w,h — 이미지 속 숫자 칸(예: '지금 N 명') 위에 '지금 N명 신청 중' 숫자를 덮는다. 숫자를 안 쓰는 강의면 그림 그대로.
                      const countBox = parseCountLink(link)
                      const overlay = countBox && applicantCount != null ? { box: countBox, text: applicantCount.toLocaleString() } : undefined
                      const img = <LandingImage src={url} alt={`${shownTitle} 상세 ${idx + 1}`} eager={idx === 0 && !hasPromo} overlay={overlay} />
                      if (!link || countBox) return <Fragment key={key}>{img}</Fragment>
                      // #apply: 상세 이미지 속 '신청' 버튼 그림 — 아래 신청 버튼과 같은 흐름(비로그인 → 로그인 후 복귀해 신청 이어짐)
                      if (link === '#apply') {
                        return (
                          <button key={key} type="button" onClick={applyFromImage} disabled={purchasing} aria-label="강의 신청하기"
                            className="block w-full p-0 m-0 border-none bg-transparent cursor-pointer disabled:cursor-wait">
                            {img}
                          </button>
                        )
                      }
                      // 내부 경로(/...)는 SPA 이동, 그 외(http 등)는 새 탭으로 연다.
                      if (link.startsWith('/')) return <Link key={key} to={link} className="block">{img}</Link>
                      return <a key={key} href={link} target="_blank" rel="noopener noreferrer" className="block">{img}</a>
                    })}
                  </div>
                )
              })()}

              {course.description && course.description.trim() && (
                <div className="mt-6 bg-white border border-gray-200 rounded-xl p-6">
                  <div
                    className="rich-text-content text-sm text-gray-700"
                    dangerouslySetInnerHTML={{ __html: textToHtml(course.description) }}
                  />
                </div>
              )}

              {(course.strengths && course.strengths.length > 0) || (course.features && course.features.length > 0) ? (
                <div className="grid grid-cols-2 max-sm:grid-cols-1 gap-6 mt-6">
                  {course.strengths && course.strengths.length > 0 && (
                    <div className="bg-white border border-gray-200 rounded-xl p-6">
                      <h3 className="text-base font-bold text-gray-900 mb-4 flex items-center gap-2">
                        <i className="ti ti-bolt text-[#2ED573]" /> 강의 강점
                      </h3>
                      <ul className="space-y-2">
                        {course.strengths.map((s, idx) => (
                          <li key={idx} className="text-sm text-gray-700 flex items-start gap-2">
                            <i className="ti ti-check text-[#2ED573] mt-0.5 shrink-0" />
                            <span>{s}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                  {course.features && course.features.length > 0 && (
                    <div className="bg-white border border-gray-200 rounded-xl p-6">
                      <h3 className="text-base font-bold text-gray-900 mb-4 flex items-center gap-2">
                        <i className="ti ti-star text-[#2ED573]" /> 강의 특징
                      </h3>
                      <ul className="space-y-2">
                        {course.features.map((s, idx) => (
                          <li key={idx} className="text-sm text-gray-700 flex items-start gap-2">
                            <i className="ti ti-check text-[#2ED573] mt-0.5 shrink-0" />
                            <span>{s}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              ) : null}

              {variant?.bottomDisclaimer && <Disclaimer text={variant.bottomDisclaimer} className="mt-4" />}
            </div>

            <div className="md:col-start-2 md:row-start-1 md:row-span-2 max-md:order-2">
              <div className="md:sticky md:top-4">
                <p className="text-sm text-[#2ED573] font-medium">{course.instructor?.name} 강사</p>
                <h1 className="text-xl font-bold text-gray-900 mt-1">{shownTitle}</h1>
                {applyCard && applyCard.show_schedule !== false && course.scheduled_at && <ScheduleBlock startsAt={course.scheduled_at} />}

                {applyCard ? (
                  <PriceCard
                    accent={accent}
                    title={isExplicitlyFree ? '무료 강의' : '결제 예상 금액'}
                    original={priceSrc?.original_price != null && priceSrc.original_price > displayedPrice ? priceSrc.original_price : null}
                    priceText={installmentMonths > 0 && !isExplicitlyFree ? `월 ${Math.round(displayedPrice / installmentMonths).toLocaleString()}원` : `${(isExplicitlyFree ? 0 : displayedPrice).toLocaleString()} 원`}
                    discountLabel={applyCard.discount_label}
                    sub={installmentMonths > 0 && !isExplicitlyFree ? `${installmentMonths}개월 할부 시` : null}
                  />
                ) : (<>
                <div className="border-t border-gray-200 my-6" />

                <p className="font-bold text-gray-900">결제 예상 금액</p>
                {discountActive && priceSrc?.original_price != null && priceSrc.original_price > 0 && priceSrc.sale_price != null && priceSrc.sale_price < priceSrc.original_price && (
                  <p className="text-sm text-gray-400 line-through mt-2">정가 {priceSrc.original_price.toLocaleString()}원</p>
                )}
                {isExplicitlyFree ? (
                  <p className="text-4xl font-extrabold text-gray-900 mt-1">무료</p>
                ) : installmentMonths > 0 ? (
                  <>
                    <p className="text-4xl font-extrabold text-gray-900 mt-1">
                      월 {Math.round(displayedPrice / installmentMonths).toLocaleString()}원
                    </p>
                    <p className="text-lg font-medium text-gray-400 mt-1">
                      {installmentMonths}개월 할부 시
                    </p>
                  </>
                ) : (
                  <p className="text-4xl font-extrabold text-gray-900 mt-1">
                    {displayedPrice.toLocaleString()}원
                  </p>
                )}
                {discountActive && course.discount_end && (
                  <p className="text-xs text-[#2ED573] font-medium mt-1">
                    할인 종료: {new Date(course.discount_end).toLocaleString('ko-KR', { timeZone: 'Asia/Seoul', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false })}
                  </p>
                )}
                </>)}

                {!owned && <PlanPicker plans={plans} selectedId={selectedPlan?.id ?? null} onSelect={setPickedPlanId} discountActive={discountActive} />}

                {user && profile && !isFree && (
                  <p className="text-sm text-gray-500 mt-5">
                    보유 포인트: <span className="font-bold text-gray-900">{profile.points.toLocaleString()}P</span>
                  </p>
                )}

                {applyCard ? (
                  <PromoCountdownBlock
                    label={applyCard.countdown?.label}
                    endAt={applyCard.countdown?.end_at || (isClosed ? null : course.enrollment_deadline)}
                    loopMinutes={applyCard.countdown?.end_at ? applyCard.countdown?.loop_minutes : null}
                  />
                ) : course.enrollment_deadline && (
                  <div className="text-center mt-10">
                    <p className="text-sm text-gray-600">강의 모집 마감까지</p>
                    <p className={`text-2xl font-bold mt-1 ${isExpired ? 'text-gray-400' : 'text-[#2ED573]'}`}>
                      {countdownText}
                    </p>
                  </div>
                )}

                <div ref={ctaRef}>{renderActionButton()}</div>
                {isAdmin && !owned && (
                  <button
                    onClick={handleAdminGrant}
                    disabled={purchasing}
                    className="w-full py-3 mt-2 border-2 border-dashed border-purple-300 text-purple-600 bg-purple-50 font-bold text-center rounded-xl cursor-pointer hover:bg-purple-100 hover:border-purple-400 transition-colors disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-1.5"
                  >
                    <i className="ti ti-shield text-base" />
                    {purchasing ? '처리 중...' : '관리자 권한 구매'}
                  </button>
                )}
                {applicantCount != null && !isExpired && course.is_on_sale !== false && (
                  <button
                    type="button"
                    onClick={() => setApplicantsModalOpen(true)}
                    className="w-full py-4 bg-gray-900 text-white font-bold text-center rounded-xl mt-3 flex items-center justify-center gap-1.5 cursor-pointer border-none hover:bg-gray-800 transition-colors">
                    지금
                    <span className="inline-block bg-white text-[#2ED573] rounded-md px-2 py-0.5">
                      {applicantCount.toLocaleString()}명
                    </span>
                    신청 중
                    <svg
                      className="hourglass w-[18px] h-[18px] ml-px translate-y-px overflow-visible"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      aria-hidden="true"
                    >
                      {/* 상하 막대 */}
                      <path d="M5 2h14" />
                      <path d="M5 22h14" />
                      {/* 위 챔버 외곽 */}
                      <path d="M7 2v4.172a2 2 0 0 0 .586 1.414L12 12l4.414-4.414A2 2 0 0 0 17 6.172V2" />
                      {/* 아래 챔버 외곽 */}
                      <path d="M17 22v-4.172a2 2 0 0 0-.586-1.414L12 12l-4.414 4.414A2 2 0 0 0 7 17.828V22" />
                      {/* 모래 — 위 (점점 줄어듦) */}
                      <path
                        className="hourglass-sand-top"
                        d="M7.6 2.6 H16.4 L12 11.6 Z"
                        fill="#ffffff"
                        stroke="none"
                      />
                      {/* 모래 — 아래 (점점 차오름) */}
                      <path
                        className="hourglass-sand-bottom"
                        d="M7.6 21.4 H16.4 L12 12.4 Z"
                        fill="#ffffff"
                        stroke="none"
                      />
                      {/* 떨어지는 모래 줄기 */}
                      <line
                        className="hourglass-stream"
                        x1="12" y1="12" x2="12" y2="17"
                        stroke="#ffffff"
                        strokeWidth="1"
                        strokeLinecap="round"
                      />
                    </svg>
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* 관련 강의 */}
      {!secret && relatedCourses.length > 0 && (
        <section className="w-full bg-white py-12 border-t border-gray-100">
          <div className="max-w-[1200px] mx-auto px-5">
            <h2 className="text-xl font-bold text-gray-900 mb-6">관련 강의</h2>
            <div className="grid grid-cols-4 max-md:grid-cols-2 max-sm:grid-cols-1 gap-5">
              {relatedCourses.map((rc) => (
                <Link
                  key={rc.id}
                  to={`/course/${rc.id}`}
                  onClick={blockIfClosed('course', rc.enrollment_deadline)}
                  className="no-underline group"
                >
                  <div className="bg-gray-100 rounded-xl aspect-video flex items-center justify-center mb-3 overflow-hidden">
                    {rc.thumbnail_url ? (
                      <img src={rc.thumbnail_url} alt={rc.title} className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300" />
                    ) : (
                      <span className="text-xs text-gray-400">썸네일</span>
                    )}
                  </div>
                  <p className="text-sm font-bold whitespace-pre-line leading-snug mb-1 line-clamp-2 text-gray-900">
                    {rc.title}
                  </p>
                  <p className="text-xs text-gray-500">
                    {(() => {
                      if (rc.course_type === 'free' || rc.course_type === 'pre_alert' || rc.sale_price === 0) return '무료'
                      const price = (rc.sale_price && rc.sale_price > 0) ? rc.sale_price : rc.original_price
                      if (price == null) return '-'
                      return `${price.toLocaleString()}원`
                    })()}
                  </p>
                </Link>
              ))}
            </div>
          </div>
        </section>
      )}

      {/* 리뷰 섹션 */}
      {course.reviews_enabled !== false && (
        <section className="w-full bg-gray-50 py-16">
          <div className="max-w-[1200px] mx-auto px-5">
            <CourseReviewSection courseId={course.id} courseName={course.title} extraCourseIds={course.review_course_ids} />
          </div>
        </section>
      )}

      {/* 환불규정 */}
      {course.refund_policy && course.refund_policy.trim() && (
        <section className="w-full bg-white py-12 border-t border-gray-100">
          <div className="max-w-[1200px] mx-auto px-5">
            <details className="group" open>
              <summary className="list-none cursor-pointer flex items-center justify-between gap-3 py-2">
                <h2 className="text-lg font-bold text-gray-900 flex items-center gap-2">
                  <i className="ti ti-receipt-refund text-[#2ED573]" /> 환불규정
                </h2>
                <i className="ti ti-chevron-down text-gray-400 text-lg transition-transform group-open:rotate-180" />
              </summary>
              <div className="mt-4 p-5 bg-gray-50 border border-gray-100 rounded-xl">
                <div className="refund-policy-content" dangerouslySetInnerHTML={{ __html: course.refund_policy }} />
              </div>
            </details>
          </div>
        </section>
      )}

      {/* 구매 확인 모달 */}
      <Transition appear show={confirmOpen} as={Fragment}>
        <Dialog as="div" className="relative z-50" onClose={() => { if (!purchasing && !tossLoading) setConfirmOpen(false) }}>
          <Transition.Child
            as={Fragment}
            enter="ease-out duration-200"
            enterFrom="opacity-0"
            enterTo="opacity-100"
            leave="ease-in duration-150"
            leaveFrom="opacity-100"
            leaveTo="opacity-0"
          >
            <div className="fixed inset-0 bg-black/40" />
          </Transition.Child>

          <div className="fixed inset-0 overflow-y-auto">
            <div className="flex min-h-full items-center justify-center p-4">
              <Transition.Child
                as={Fragment}
                enter="ease-out duration-200"
                enterFrom="opacity-0 scale-95"
                enterTo="opacity-100 scale-100"
                leave="ease-in duration-150"
                leaveFrom="opacity-100 scale-100"
                leaveTo="opacity-0 scale-95"
              >
                <Dialog.Panel className="w-full max-w-sm rounded-2xl bg-white p-6 shadow-xl">
                  <Dialog.Title className="text-lg font-bold text-gray-900">
                    구매 확인
                  </Dialog.Title>
                  <div className="mt-4 space-y-2 text-sm text-gray-600">
                    <p>강의명: <span className="font-medium text-gray-900">{shownTitle}</span></p>
                    <PlanPicker plans={plans} selectedId={selectedPlan?.id ?? null} onSelect={setPickedPlanId} discountActive={discountActive} compact />
                    <p>결제 금액: <span className="font-bold text-gray-900">{fmtMonthly(price)}</span></p>

                    {/* 쿠폰 선택 — 이 강의에 적용 가능한 쿠폰만 노출 */}
                    <CouponSelector
                      coupons={myCoupons.filter((c) => {
                        if (c.applies_to === 'all') return true
                        if (c.applies_to === 'course') return c.course_id == null || c.course_id === course.id
                        return false
                      })}
                      selected={selectedCoupon}
                      onSelect={setSelectedCoupon}
                      price={price}
                    />

                    {selectedCoupon && <p>할인 적용: <span className="font-bold text-[#2ED573]">-{fmtMonthly(couponDiscount)}</span></p>}
                    <p>최종 결제: <span className="font-bold text-gray-900">{fmtMonthly(finalPrice)}</span></p>
                    {installmentMonths > 0 && (
                      <p className="text-xs text-gray-400">{installmentMonths}개월 할부 시</p>
                    )}
                  </div>

                  {/* 결제 방식 선택 (0원이면 숨김) */}
                  {finalPrice > 0 && (
                  <div className="mb-4 mt-4">
                    <p className="text-xs font-bold text-gray-600 mb-2">결제 방식</p>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={() => setPayMethod('toss')}
                        className={`flex-1 py-2.5 rounded-lg text-sm font-medium border cursor-pointer transition-colors ${payMethod === 'toss' ? 'bg-blue-600 text-white border-blue-600' : 'bg-white text-gray-500 border-gray-200'}`}
                      >
                        <i className="ti ti-credit-card mr-1" />카드 결제
                      </button>
                      <button
                        type="button"
                        onClick={() => setPayMethod('points')}
                        className={`flex-1 py-2.5 rounded-lg text-sm font-medium border cursor-pointer transition-colors ${payMethod === 'points' ? 'bg-[#2ED573] text-white border-[#2ED573]' : 'bg-white text-gray-500 border-gray-200'}`}
                      >
                        <i className="ti ti-coin mr-1" />포인트 ({profile?.points?.toLocaleString() || 0}P)
                      </button>
                    </div>
                  </div>
                  )}

                  {finalPrice > 0 && payMethod === 'points' && (
                    <div className="space-y-2 text-sm text-gray-600">
                      <hr className="border-gray-100 my-2" />
                      <p>보유 포인트: <span className="font-bold text-gray-900">{(profile?.points ?? 0).toLocaleString()}P</span></p>
                      <p>결제 후 잔액: <span className="font-bold text-[#2ED573]">{((profile?.points ?? 0) - finalPrice).toLocaleString()}P</span></p>
                    </div>
                  )}

                  {finalPrice > 0 && payMethod === 'points' && (profile?.points ?? 0) < finalPrice ? (
                    <div className="mt-4 rounded-lg bg-red-50 p-3 text-sm text-red-600">
                      포인트가 부족합니다. 충전 후 다시 시도해 주세요.
                    </div>
                  ) : null}

                  <div className="mt-6 flex gap-3">
                    <button
                      onClick={() => setConfirmOpen(false)}
                      className="flex-1 rounded-xl border border-gray-200 py-3 text-sm font-bold text-gray-700 cursor-pointer bg-white"
                    >
                      취소
                    </button>
                    {finalPrice === 0 ? (
                      <button
                        onClick={handleConfirmPurchase}
                        disabled={purchasing}
                        className="flex-1 rounded-xl bg-[#2ED573] py-3 text-sm font-bold text-white cursor-pointer border-none disabled:opacity-50 disabled:cursor-not-allowed"
                      >
                        {purchasing ? '처리 중...' : '강의 신청하기'}
                      </button>
                    ) : payMethod === 'toss' ? (
                      <button
                        onClick={() => handleTossPayment(course.id, course.title, finalPrice)}
                        disabled={tossLoading}
                        className="flex-1 rounded-xl bg-blue-600 py-3 text-sm font-bold text-white cursor-pointer border-none disabled:opacity-50 disabled:cursor-not-allowed"
                      >
                        {tossLoading ? '결제 준비 중...' : `${fmtMonthly(finalPrice)} 카드 결제`}
                      </button>
                    ) : (
                      <button
                        onClick={handleConfirmPurchase}
                        disabled={purchasing || (profile?.points ?? 0) < finalPrice}
                        className="flex-1 rounded-xl bg-[#2ED573] py-3 text-sm font-bold text-white cursor-pointer border-none disabled:opacity-50 disabled:cursor-not-allowed"
                      >
                        {purchasing ? '처리 중...' : `${finalPrice.toLocaleString()}P 구매하기`}
                      </button>
                    )}
                  </div>
                </Dialog.Panel>
              </Transition.Child>
            </div>
          </div>
        </Dialog>
      </Transition>

      {/* 신청자 목록 모달 — 클릭시 마스킹된 신청자 자동 롤링 */}
      <Transition appear show={applicantsModalOpen} as={Fragment}>
        <Dialog as="div" className="relative z-50" onClose={() => setApplicantsModalOpen(false)}>
          <Transition.Child as={Fragment}
            enter="ease-out duration-200" enterFrom="opacity-0" enterTo="opacity-100"
            leave="ease-in duration-150" leaveFrom="opacity-100" leaveTo="opacity-0">
            <div className="fixed inset-0 bg-black/50" />
          </Transition.Child>
          <div className="fixed inset-0 overflow-y-auto">
            <div className="flex min-h-full items-center justify-center p-4">
              <Transition.Child as={Fragment}
                enter="ease-out duration-200" enterFrom="opacity-0 scale-95" enterTo="opacity-100 scale-100"
                leave="ease-in duration-150" leaveFrom="opacity-100 scale-100" leaveTo="opacity-0 scale-95">
                <Dialog.Panel className="bg-white rounded-2xl shadow-xl w-full max-w-md p-6 relative">
                  <button
                    type="button"
                    onClick={() => setApplicantsModalOpen(false)}
                    className="absolute top-4 right-4 w-8 h-8 flex items-center justify-center bg-transparent border-none cursor-pointer text-gray-400 hover:text-gray-600"
                    aria-label="닫기"
                  >
                    <i className="ti ti-x text-xl" />
                  </button>

                  <Dialog.Title className="text-lg font-bold text-gray-900 flex items-center gap-1.5">
                    <i className="ti ti-users-group text-[#2ED573]" />
                    실시간 신청자
                    {applicantCount != null && <span className="text-[#2ED573]">{applicantCount.toLocaleString()}명</span>}
                  </Dialog.Title>
                  <p className="text-xs text-gray-500 mt-1">개인정보 보호를 위해 일부 정보가 마스킹 처리되었습니다</p>

                  <div
                    className="relative h-[320px] overflow-hidden mt-4 -mx-6"
                    style={{
                      maskImage: 'linear-gradient(to bottom, transparent 0, black 20px, black calc(100% - 20px), transparent 100%)',
                      WebkitMaskImage: 'linear-gradient(to bottom, transparent 0, black 20px, black calc(100% - 20px), transparent 100%)',
                    }}
                  >
                    <div className="animate-applicants-roll">
                      {[...fakeApplicants, ...fakeApplicants].map((item, i) => (
                        <div key={i} className="flex items-center justify-between px-6 py-2.5">
                          <div className="flex items-center gap-2.5 min-w-0">
                            <div className="w-8 h-8 rounded-full bg-gray-100 flex items-center justify-center text-gray-400 shrink-0">
                              <i className="ti ti-user text-base" />
                            </div>
                            <div className="min-w-0">
                              <p className="text-sm font-medium text-gray-900 truncate">{item.display}</p>
                              <p className="text-xs text-gray-400 truncate">{item.sub}</p>
                            </div>
                          </div>
                          <div className="text-right shrink-0 ml-2">
                            <p className="text-xs text-[#2ED573] font-medium">신청 완료</p>
                            <p className="text-[10px] text-gray-400 mt-0.5">{item.timeAgo}</p>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                </Dialog.Panel>
              </Transition.Child>
            </div>
          </div>
        </Dialog>
      </Transition>

      {/* 비회원 간편 가입 모달 — allow_guest_purchase=true 인 랜딩에서 진입했을 때 */}
      <GuestSignupModal
        isOpen={guestModalOpen}
        onClose={() => setGuestModalOpen(false)}
        signupReferrer={fromSlug ? `/landing/${fromSlug}` : undefined}
        description={course?.title ? `"${variant?.title ?? course.title}" 을(를) 회원가입 없이 바로 구매하세요.` : undefined}
        onSuccess={() => {
          // 모달만 닫고 플래그 세팅 → useEffect 가 user 준비되는 순간 자동으로 구매 플로우 진행
          setGuestModalOpen(false)
          setPendingAutoPurchase(true)
          refreshProfile()
        }}
      />

      {/* 구매 직후 안내 링크 카운트다운 모달 */}
      <AfterPurchaseLinkModal
        url={afterPurchaseLink}
        onClose={() => setAfterPurchaseLink(null)}
        itemLabel="강의"
        live={isUpcomingLive(course.scheduled_at) ? { courseId: course.id, title: course.title, startsAt: course.scheduled_at, openchatUrl: course.after_purchase_url } : null}
        tracking={{
          contentId: buildContentId('course', course.id),
          contentName: course.title,
          instructorName: course.instructor?.name ?? null,
          email: profile?.email,
          phone: profile?.phone,
        }}
      />

      {/* 모바일 전용 하단 고정 CTA — 스크롤로 본문 신청 버튼이 사라지면 노출 */}
      {showStickyCta && (
        <div className="md:hidden fixed left-0 right-0 bottom-[max(1rem,env(safe-area-inset-bottom))] z-40 px-4 [&>*]:!mt-0 [&>*+*]:mt-2 [&>*]:shadow-[0_8px_24px_rgba(0,0,0,0.22)]">
          {renderActionButton()}
        </div>
      )}
    </>
  )
}

export default CourseDetailPage
