import { logPaymentAttempt, logPaymentError } from '../lib/paymentAttempts'
import { useState, useEffect, useMemo, useRef, Fragment, lazy, Suspense } from 'react'
import { useParams, Link, useNavigate, useSearchParams } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { useAuth } from '../contexts/AuthContext'
import { purchaseService } from '../services/purchaseService'
import { EBOOK_PUBLIC_COLUMNS } from '../services/ebookService'
import { Dialog, Transition } from '@headlessui/react'
import toast from 'react-hot-toast'
import { couponService } from '../services/couponService'
import { webhookService } from '../services/webhookService'
import { webhookScheduleService } from '../services/webhookScheduleService'
import CouponSelector from '../components/CouponSelector'
import LandingImage from '../components/LandingImage'
import SeoHead from '../components/SeoHead'
import { loadTossPayments } from '@tosspayments/tosspayments-sdk'
import { paymentService } from '../services/paymentService'
import type { EbookWithInstructor, Coupon } from '../types'
import { useClosedAccessGuard, useRedirectIfClosed } from '../hooks/useClosedAccessGuard'
import { trackViewItem, trackFreeEnroll, trackBeginCheckout, trackPurchase, buildContentId, ebookCategoryLabel } from '../lib/tracking'
import { rememberPostLogin, takePostLoginAction } from '../lib/postLogin'
import { detectInAppBrowser } from '../lib/inAppBrowser'
import { usePromoSettings, displaySeats } from '../lib/promoSettings'
import PromoTopBanner from '../components/PromoTopBanner'
import { PromoCountdownBlock, SeatsBadge, PriceCard, ACCENT } from '../components/ApplyCardParts'
import AfterPurchaseLinkModal from '../components/AfterPurchaseLinkModal'
import { trackOpenChatJoin } from '../lib/tracking'
import { logOpenChat } from '../lib/openchatLog'
import { STATIC_LANDINGS, EBOOK_STATIC_LANDINGS } from '../lib/staticLandings'
import { setChromeHidden } from '../lib/chrome'

const StaticLandingEmbed = lazy(() => import('../components/StaticLandingEmbed'))

function EbookDetailPage() {
  const { id } = useParams()
  const ebookId = id ? Number(id) : null
  // 신청 카드·상단 배너 설정 — 캐시 없이 바로 읽어 관리자 변경이 즉시 보이게
  const promo = usePromoSettings('ebook', ebookId)
  const applyCard = promo?.apply_card?.enabled ? promo.apply_card : null
  const accent = applyCard?.accent === 'blue' ? 'blue' : 'green'
  const seats = displaySeats(applyCard, ebookId ?? 0)
  const navigate = useNavigate()
  const { user, profile, loading: authLoading, refreshProfile, isAdmin } = useAuth()
  const { blockIfClosed } = useClosedAccessGuard()
  const [searchParams] = useSearchParams()
  const isPreview = searchParams.get('preview') === '1'
  useEffect(() => { webhookService.markLandingEntry() }, [])

  // 어드민의 "미리보기" 버튼이 localStorage 에 넣어둔 편집 중 데이터 — 서버 ebook 위에 overlay.
  const previewOverrides = useMemo(() => {
    if (!isPreview || !ebookId) return null
    try {
      const raw = localStorage.getItem(`preview_ebook_${ebookId}`)
      if (!raw) return null
      return JSON.parse(raw) as Record<string, unknown>
    } catch {
      return null
    }
  }, [isPreview, ebookId])

  const [serverEbook, setServerEbook] = useState<EbookWithInstructor | null>(null)
  const ebook = useMemo(() => {
    if (!serverEbook) return serverEbook
    if (!previewOverrides) return serverEbook
    return { ...serverEbook, ...previewOverrides } as EbookWithInstructor
  }, [serverEbook, previewOverrides])
  const setEbook = setServerEbook
  const [loading, setLoading] = useState(true)
  const [owned, setOwned] = useState(false)
  const [ownershipLoading, setOwnershipLoading] = useState(true)
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [purchasing, setPurchasing] = useState(false)
  // 받은 직후 오픈채팅 안내 창 (ebook.after_purchase_url 이 있을 때)
  const [afterPurchaseLink, setAfterPurchaseLink] = useState<string | null>(null)
  const [myCoupons, setMyCoupons] = useState<Coupon[]>([])
  const [selectedCoupon, setSelectedCoupon] = useState<Coupon | null>(null)
  const [payMethod, setPayMethod] = useState<'points' | 'toss'>('toss')
  const [tossLoading, setTossLoading] = useState(false)
  const [relatedEbooks, setRelatedEbooks] = useState<Array<{ id: number; title: string; thumbnail_url: string | null; sale_price: number | null; is_free: boolean; close_date: string | null }>>([])
  // ViewContent(view_item) 전환 이벤트 — 전자책별 1회만 발화
  const viewItemFiredRef = useRef<number | null>(null)

  useEffect(() => {
    if (!ebook?.related_ebook_ids || ebook.related_ebook_ids.length === 0) {
      setRelatedEbooks([])
      return
    }
    let cancelled = false
    supabase
      .from('ebooks')
      .select('id, title, thumbnail_url, sale_price, is_free, close_date')
      .in('id', ebook.related_ebook_ids)
      .eq('is_published', true)
      .then(({ data }) => {
        if (!cancelled) setRelatedEbooks((data ?? []) as typeof relatedEbooks)
      })
    return () => { cancelled = true }
  }, [ebook?.related_ebook_ids])

  useEffect(() => {
    if (!id) return
    setLoading(true)
    setOwned(false)
    setOwnershipLoading(true)
    const fetchEbook = async () => {
      try {
        const { data, error } = await supabase
          .from('ebooks')
          .select(`${EBOOK_PUBLIC_COLUMNS}, instructor:instructors(id, name)`)
          .eq('id', Number(id))
          .single()
        if (error) throw error
        setEbook(data as EbookWithInstructor)
      } catch {
        setEbook(null)
      } finally {
        setLoading(false)
      }
    }
    fetchEbook()
  }, [id])

  useEffect(() => {
    if (!user || !ebookId) {
      setOwnershipLoading(false)
      return
    }
    const checkOwned = async () => {
      try {
        const result = await purchaseService.checkOwnership(user.id, null, ebookId)
        setOwned(result)
      } catch {
        setOwned(false)
      } finally {
        setOwnershipLoading(false)
      }
    }
    checkOwned()
  }, [user, ebookId])

  useEffect(() => {
    if (!user) return
    couponService.getUsableCoupons(user.id).then(setMyCoupons).catch(() => {})
  }, [user])

  const isFree = ebook?.is_free === true

  // 마감된 전자책 직접 URL 접근 차단 — 어드민/미리보기/이미 보유한 사용자는 우회
  useRedirectIfClosed({
    kind: 'ebook',
    deadline: ebook?.close_date,
    fallback: isFree ? '/ebooks/free' : '/ebooks/secret',
    active: !loading && !!ebook && !ownershipLoading && !owned && !isAdmin && !isPreview,
  })

  const now = Date.now()
  const discountActive = !!ebook && !isFree && (
    !ebook.discount_start && !ebook.discount_end ? true :
    (!ebook.discount_start || new Date(ebook.discount_start).getTime() <= now) &&
    (!ebook.discount_end || new Date(ebook.discount_end).getTime() > now)
  )
  const displayedPrice = isFree ? 0
    : discountActive && ebook?.sale_price != null ? ebook.sale_price
    : ebook?.original_price ?? ebook?.sale_price ?? 0
  const price = displayedPrice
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

  // ViewContent — 전자책 상세 진입 시 1회 (전환이벤트설계서 #2)
  useEffect(() => {
    if (!ebook || viewItemFiredRef.current === ebook.id) return
    viewItemFiredRef.current = ebook.id
    trackViewItem({
      contentId: buildContentId('ebook', ebook.id),
      contentName: ebook.title,
      contentCategory: ebookCategoryLabel(ebook.is_free),
      instructorName: ebook.instructor?.name ?? null,
      value: displayedPrice,
      user: { email: profile?.email, phone: profile?.phone },
    })
  }, [ebook, displayedPrice, profile?.email, profile?.phone])

  const handlePurchaseClick = () => {
    if (!user) {
      // 로그인(가입·회원정보 입력 포함)을 마치면 이 전자책으로 돌아와 신청을 이어서 한다 (아래 resume effect)
      rememberPostLogin('purchase')
      navigate('/login')
      return
    }

    if (profile && (!profile.phone || !profile.name || !profile.gender || !profile.birth_date)) {
      toast.error('회원정보를 먼저 입력해주세요.')
      rememberPostLogin('purchase')
      navigate('/mypage')
      return
    }

    if (owned) {
      navigate('/my-classroom?tab=ebook')
      return
    }

    if (ebook?.close_date && new Date(ebook.close_date).getTime() <= Date.now()) {
      toast.error('판매가 마감된 전자책입니다.')
      return
    }

    if (isFree) {
      handleEnrollFree()
      return
    }

    setConfirmOpen(true)
  }

  // 로그인 전에 '신청'을 눌렀던 사람이 돌아오면 이어서 — 무료는 바로 받기, 유료는 결제 확인 창.
  // 보유 여부는 로그인 직후 반영 전일 수 있어 다시 조회한다.
  // 랜딩의 결제 버튼에서 온 경우(?ext_act=purchase) — 강의 상세와 같이 주소에서 표시를 지우고 '로그인 뒤 이어서 구매'로 기억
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
  useEffect(() => {
    if (!extResume || authLoading || user) return
    navigate('/login')
  }, [extResume, authLoading, user, navigate])

  const resumeTriedRef = useRef(false)
  useEffect(() => {
    if (resumeTriedRef.current || !user || !profile || !ebook || !ebookId) return
    resumeTriedRef.current = true
    if (takePostLoginAction() !== 'purchase') return
    if (ebook.is_on_sale === false) return
    if (ebook.close_date && new Date(ebook.close_date).getTime() <= Date.now()) return
    purchaseService.checkOwnership(user.id, null, ebookId)
      .then((has) => {
        if (has) { setOwned(true); toast('이미 받은 전자책입니다.'); return }
        handlePurchaseClick()
      })
      .catch(() => {})
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user, profile, ebook, ebookId])

  const handleEnrollFree = async () => {
    if (!user || !ebook || !ebookId) return
    setPurchasing(true)
    try {
      await purchaseService.enrollFree({ ebookId })
      // 무료 구매 알림톡 ('purchase' built-in event 는 legacy 라 호출하지 않음 — purchase_ebook_free custom event 가 대체)
      // 강의용 purchase_free 와 분리되어 전자책 전용 카카오 템플릿코드/변수를 글로벌 기본으로 관리 가능.
      webhookService.fireCustomEvent('purchase_ebook_free', {
        is_free: ebook.is_free,
        price: 0,
        original_price: ebook.original_price ?? ebook.sale_price ?? 0,
        type: 'ebook',
      }, {
        userId: user.id,
        userName: profile?.name || '',
        userPhone: profile?.phone || '',
        userEmail: profile?.email || '',
        title: ebook.title,
        scope: 'ebook',
        scopeId: ebook.id,
      }).catch(() => {})
      // Lead — 무료 전자책 신청 완료 (전환이벤트설계서 #3)
      trackFreeEnroll({
        orderId: `free_ebook_${ebook.id}_${user.id}`,
        contentId: buildContentId('ebook', ebook.id),
        contentName: ebook.title,
        contentCategory: ebookCategoryLabel(ebook.is_free),
        instructorName: ebook.instructor?.name ?? null,
        user: { email: profile?.email, phone: profile?.phone },
      })
      toast.success('전자책이 등록되었습니다!')
      setOwned(true)
      if (ebook.after_purchase_url) setAfterPurchaseLink(ebook.after_purchase_url)
      await refreshProfile()
    } catch (err) {
      const message = err instanceof Error ? err.message : '등록에 실패했습니다.'
      toast.error(message)
    } finally {
      setPurchasing(false)
    }
  }

  const handleAdminGrant = async () => {
    if (!user || !ebook || !ebookId) return
    setPurchasing(true)
    try {
      await purchaseService.enrollFree({ ebookId })
      // 관리자 테스트 등록이므로 구매 알림톡 발송은 스킵.
      toast.success('관리자 권한으로 전자책이 등록되었습니다.')
      setOwned(true)
      await refreshProfile()
    } catch (err) {
      const message = err instanceof Error ? err.message : '등록에 실패했습니다.'
      toast.error(message)
    } finally {
      setPurchasing(false)
    }
  }

  const handleConfirmPurchase = async () => {
    if (!user || !ebook || !ebookId || !profile) return
    setPurchasing(true)
    try {
      await purchaseService.purchaseWithPoints({ ebookId }, selectedCoupon?.id)
      // 쿠폰 사용 처리는 서버(purchase_with_points)가 함께 수행
      // 무료/유료 분기 알림톡 (ebook.is_free 기준)
      // ('purchase' built-in event 는 더 이상 호출하지 않음 — purchase_ebook_free/premium custom event 가 대체)
      // 강의용 purchase_free/premium 과 별도 코드 — 전자책 카카오 템플릿이 강의와 변수 세트가 달라 분리.
      webhookService.fireCustomEvent(ebook.is_free ? 'purchase_ebook_free' : 'purchase_ebook_premium', {
        is_free: ebook.is_free,
        price: finalPrice,
        original_price: ebook.original_price ?? ebook.sale_price ?? 0,
        type: 'ebook',
      }, {
        userId: user.id,
        userName: profile.name || '',
        userPhone: profile.phone || '',
        userEmail: profile.email || '',
        title: ebook.title,
        scope: 'ebook',
        scopeId: ebook.id,
      }).catch(() => {})
      webhookScheduleService.enqueueForPurchase({ userId: user.id, userName: profile.name || '', userPhone: profile.phone || '', userEmail: profile.email || '', scope: 'ebook', scopeId: ebook.id, courseTitle: ebook.title }).catch(() => {})
      // 포인트(또는 쿠폰 0원) 결제 완료 — 금액 기준으로 Purchase / Lead 분기 (전환이벤트설계서 #7 / #3)
      {
        const orderId = `points_ebook_${ebook.id}_${user.id}`
        const contentId = buildContentId('ebook', ebook.id)
        const contentCategory = ebookCategoryLabel(ebook.is_free)
        const contact = { email: profile.email, phone: profile.phone }
        if (finalPrice > 0) {
          trackPurchase({
            orderId,
            contentId,
            contentName: ebook.title,
            contentCategory,
            instructorName: ebook.instructor?.name ?? null,
            value: finalPrice,
            coupon: selectedCoupon?.code ?? '',
            user: contact,
          })
        } else {
          trackFreeEnroll({
            orderId,
            contentId,
            contentName: ebook.title,
            contentCategory,
            instructorName: ebook.instructor?.name ?? null,
            user: contact,
          })
        }
      }
      toast.success('전자책을 구매했습니다!')
      setOwned(true)
      setConfirmOpen(false)
      if (ebook.after_purchase_url) setAfterPurchaseLink(ebook.after_purchase_url)
      setSelectedCoupon(null)
      await refreshProfile()
    } catch (err) {
      const message = err instanceof Error ? err.message : '구매에 실패했습니다.'
      toast.error(message)
    } finally {
      setPurchasing(false)
    }
  }

  const handleTossPayment = async (ebookIdVal: number, title: string, price: number) => {
    // 결제창 기록용(결제 흐름에는 관여하지 않음)
    let attempt: { kind: 'ebook'; productId: number; orderId: string; amount: number } | null = null
    try {
      setTossLoading(true)
      const clientKey = await paymentService.getClientKey()
      if (!clientKey) {
        toast.error('결제 설정이 완료되지 않았습니다.')
        return
      }
      const tossPayments = await loadTossPayments(clientKey)
      const payment = tossPayments.payment({ customerKey: user!.id })
      const orderId = paymentService.generateOrderId() + `_ebook_${ebookIdVal}`

      // InitiateCheckout — 결제창 호출 직전 (전환이벤트설계서 #6)
      trackBeginCheckout({
        orderId,
        contentId: buildContentId('ebook', ebookIdVal),
        contentName: title,
        contentCategory: ebookCategoryLabel(ebook?.is_free),
        instructorName: ebook?.instructor?.name ?? null,
        value: price,
        user: { email: profile?.email, phone: profile?.phone },
      })

      setConfirmOpen(false)
      attempt = { kind: 'ebook', productId: ebookIdVal, orderId, amount: price }
      logPaymentAttempt('open', attempt)
      await payment.requestPayment({
        method: 'CARD',
        amount: { currency: 'KRW', value: price },
        orderId,
        orderName: title,
        // 쿠폰은 결제 완료 화면 → 서버 확인으로 넘겨 서버가 금액을 다시 계산한다
        successUrl: `${window.location.origin}/payment/success${selectedCoupon && couponDiscount > 0 ? `?coupon=${selectedCoupon.id}` : ""}`,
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

  // 시크릿 화면(받은 HTML 랜딩 설정 secret) — 강의 상세와 같게 사이트 헤더·푸터·상담 버튼·상단 배너·관련 전자책·탭 아이콘을 숨긴다
  const secretSlug = ebook ? EBOOK_STATIC_LANDINGS[ebook.id] : undefined
  const secret = !!(secretSlug && STATIC_LANDINGS[secretSlug]?.secret)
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

  if (loading) {
    return (
      <section className="w-full bg-white py-10">
        <div className="max-w-[1200px] mx-auto px-5 animate-pulse">
          <div className="flex gap-8 max-md:flex-col">
            <div className="flex-1 bg-gray-200 rounded-xl h-[500px]" />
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

  if (!ebook) {
    return (
      <section className="w-full bg-white py-10">
        <div className="max-w-[1200px] mx-auto px-5 text-center text-gray-500 py-20">
          전자책 정보를 찾을 수 없습니다.
        </div>
      </section>
    )
  }

  const staticSlug = EBOOK_STATIC_LANDINGS[ebook.id]
  const staticLanding = staticSlug ? STATIC_LANDINGS[staticSlug] : null

  const renderActionButton = () => {
    if (ebook && ebook.is_on_sale === false && !owned) {
      return (
        <button disabled className="w-full py-4 bg-gray-300 text-white font-bold text-center rounded-xl mt-6 cursor-not-allowed border-none">
          판매 준비 중
        </button>
      )
    }
    if (ownershipLoading) {
      return (
        <button disabled className="w-full py-4 bg-gray-300 text-white font-bold text-center rounded-xl mt-6 cursor-not-allowed border-none">
          확인 중...
        </button>
      )
    }

    if (ebook && ebook.close_date && new Date(ebook.close_date).getTime() <= Date.now() && !owned) {
      return (
        <button disabled className="w-full py-4 bg-gray-900 text-white font-bold text-center rounded-xl mt-6 cursor-not-allowed border-none">
          판매 마감
        </button>
      )
    }

    if (owned) {
      const chatUrl = ebook?.after_purchase_url
      return (
        <>
          <button
            onClick={() => navigate('/my-classroom?tab=ebook')}
            className="w-full py-4 bg-gray-900 text-white font-bold text-center rounded-xl mt-6 cursor-pointer border-none"
          >
            내 강의실로 이동
          </button>
          {ebook && chatUrl && (
            <a
              href={chatUrl}
              target="_blank"
              rel="noopener noreferrer"
              onClick={() => {
                // 오픈채팅 입장 — 받은 직후 안내 창과 같은 전환·기록 (dedupeKey=url 로 세션당 1회 발화, DB 는 최초 1회)
                trackOpenChatJoin({
                  dedupeKey: chatUrl,
                  contentId: buildContentId('ebook', ebook.id),
                  contentName: ebook.title,
                  instructorName: ebook.instructor?.name ?? null,
                  user: { email: profile?.email, phone: profile?.phone },
                })
                logOpenChat(buildContentId('ebook', ebook.id), true)
              }}
              className="w-full py-4 bg-[#2ED573] text-white font-bold text-center rounded-xl mt-2 cursor-pointer no-underline flex items-center justify-center gap-1.5 hover:bg-[#25B866] transition-colors"
            >
              <i className="ti ti-message-circle text-base" />
              오픈채팅방 입장하기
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
          ? `w-full py-[18px] ${ACCENT[accent].bg} ${ACCENT[accent].hover} text-white text-[17px] font-extrabold text-center rounded-2xl mt-5 cursor-pointer border-none shadow-lg ${ACCENT[accent].shadow} transition-colors disabled:opacity-50 disabled:cursor-not-allowed`
          : 'w-full py-4 bg-[#2ED573] text-white font-bold text-center rounded-xl mt-6 cursor-pointer border-none disabled:opacity-50 disabled:cursor-not-allowed'}
      >
        {purchasing ? '처리 중...' : (applyCard?.button_label?.trim() || (isFree ? '무료로 받기' : '구매하기'))}
        {!purchasing && seats != null && <SeatsBadge seats={seats} accent={accent} />}
      </button>
    )
  }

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
        title: ebook.seo?.title || ebook.title,
        description: ebook.seo?.description || undefined,
        keywords: ebook.seo?.keywords || undefined,
        author: ebook.seo?.author || undefined,
        ogTitle: ebook.seo?.ogTitle,
        ogDescription: ebook.seo?.ogDescription,
        ogImage: ebook.seo?.ogImage || ebook.thumbnail_url || undefined,
        twitterTitle: ebook.seo?.twitterTitle,
        twitterDescription: ebook.seo?.twitterDescription,
        twitterImage: ebook.seo?.twitterImage || ebook.thumbnail_url || undefined,
      }} />
      <section className="w-full bg-white py-10">
        <div className="max-w-[1200px] mx-auto px-5">
          <div className="flex gap-8 max-md:flex-col">
            {/* 왼쪽: 표지 + 랜딩 이미지 */}
            <div className="flex-1 min-w-0">
              {staticLanding ? (
                // 받은 HTML 상세 — 표지·상세 이미지 대신 넣는다. 안의 구매 버튼은 오른쪽 구매 버튼과 같은 흐름
                <div className="rounded-xl overflow-hidden">
                  <Suspense fallback={<div className="bg-gray-100 min-h-[600px] animate-pulse" />}>
                    <StaticLandingEmbed src={staticLanding.src} title={ebook.title}
                      applyHrefs={staticLanding.applyHrefs} applySelectors={staticLanding.applySelectors}
                      onApply={() => handlePurchaseClick()} />
                  </Suspense>
                </div>
              ) : (<>
              <div className="bg-gray-100 rounded-xl min-h-[500px] flex items-center justify-center overflow-hidden">
                {ebook.thumbnail_url ? (
                  <img src={ebook.thumbnail_url} alt={ebook.title} className="w-full h-auto" />
                ) : (
                  <span className="text-sm text-gray-400">전자책 표지 이미지</span>
                )}
              </div>
              {(() => {
                const urls = (ebook.landing_image_urls && ebook.landing_image_urls.length > 0)
                  ? ebook.landing_image_urls
                  : (ebook.landing_image_url ? [ebook.landing_image_url] : [])
                const links = ebook.landing_image_links ?? []
                if (urls.length === 0) return null
                return (
                  <div className="bg-gray-100 rounded-xl overflow-hidden mt-6">
                    {urls.map((url, idx) => {
                      const key = `${url}-${idx}`
                      const link = (links[idx] || '').trim()
                      // 첫 화면 대표는 위 썸네일 — 상세 이미지는 모두 가까워질 때 받는다
                      const img = <LandingImage src={url} alt={`${ebook.title} 상세 ${idx + 1}`} />
                      if (!link) return <Fragment key={key}>{img}</Fragment>
                      // 내부 경로(/...)는 SPA 이동, 그 외(http 등)는 새 탭으로 연다.
                      if (link.startsWith('/')) return <Link key={key} to={link} className="block">{img}</Link>
                      return <a key={key} href={link} target="_blank" rel="noopener noreferrer" className="block">{img}</a>
                    })}
                  </div>
                )
              })()}
              </>)}

              {(ebook.strengths && ebook.strengths.length > 0) || (ebook.features && ebook.features.length > 0) ? (
                <div className="grid grid-cols-2 max-sm:grid-cols-1 gap-6 mt-6">
                  {ebook.strengths && ebook.strengths.length > 0 && (
                    <div className="bg-white border border-gray-200 rounded-xl p-6">
                      <h3 className="text-base font-bold text-gray-900 mb-4 flex items-center gap-2">
                        <i className="ti ti-bolt text-[#2ED573]" /> 강점
                      </h3>
                      <ul className="space-y-2">
                        {ebook.strengths.map((s, idx) => (
                          <li key={idx} className="text-sm text-gray-700 flex items-start gap-2">
                            <i className="ti ti-check text-[#2ED573] mt-0.5 shrink-0" />
                            <span>{s}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                  {ebook.features && ebook.features.length > 0 && (
                    <div className="bg-white border border-gray-200 rounded-xl p-6">
                      <h3 className="text-base font-bold text-gray-900 mb-4 flex items-center gap-2">
                        <i className="ti ti-star text-[#2ED573]" /> 특징
                      </h3>
                      <ul className="space-y-2">
                        {ebook.features.map((s, idx) => (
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
            </div>

            {/* 오른쪽: 정보 */}
            <div className="w-[340px] max-md:w-full shrink-0">
              <div className="sticky top-4">
                {ebook.instructor && (
                  <Link to={`/instructors/${ebook.instructor.id}`} className="text-sm text-[#2ED573] font-medium no-underline hover:underline">
                    {ebook.instructor.name} 강사
                  </Link>
                )}
                <h1 className="text-xl font-bold text-gray-900 mt-1">{ebook.title}</h1>

                {ebook.is_hot && (
                  <span className="inline-block mt-3 px-3 py-1 bg-[#2ED573] text-white text-xs font-bold rounded-full">
                    HOT
                  </span>
                )}

                <div className="border-t border-gray-200 my-6" />

                {applyCard ? (
                  <PriceCard
                    accent={accent}
                    title={isFree || displayedPrice === 0 ? '무료 전자책' : '가격'}
                    original={ebook.original_price != null && ebook.original_price > displayedPrice ? ebook.original_price : null}
                    priceText={`${(isFree ? 0 : displayedPrice).toLocaleString()} 원`}
                    discountLabel={applyCard.discount_label}
                  />
                ) : (<>
                <p className="font-bold text-gray-900">가격</p>
                {discountActive && ebook.original_price != null && ebook.original_price > 0 && ebook.sale_price != null && ebook.sale_price < ebook.original_price && (
                  <p className="text-sm text-gray-400 line-through mt-2">
                    정가 {ebook.original_price.toLocaleString()}원
                  </p>
                )}
                <p className="text-4xl font-extrabold text-gray-900 mt-1">
                  {isFree || displayedPrice === 0 ? '무료' : `${displayedPrice.toLocaleString()}원`}
                </p>
                </>)}

                {user && profile && !isFree && (
                  <p className="text-sm text-gray-500 mt-2">
                    보유 포인트: <span className="font-bold text-gray-900">{profile.points.toLocaleString()}P</span>
                  </p>
                )}

                <div className="border-t border-gray-200 my-6" />

                <div className="text-sm text-gray-500 space-y-2">
                  <div className="flex items-center gap-2">
                    <i className="ti ti-clock text-[#2ED573]" />
                    <span>열람 기간: {ebook.duration_days && ebook.duration_days > 0 ? `${ebook.duration_days}일` : '무제한'}</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <i className="ti ti-device-mobile text-[#2ED573]" />
                    <span>PC, 모바일 열람 가능</span>
                  </div>
                </div>

                {applyCard && (applyCard.countdown?.end_at || ebook.close_date) && (
                  <PromoCountdownBlock
                    label={applyCard.countdown?.label}
                    endAt={applyCard.countdown?.end_at || ebook.close_date}
                    loopMinutes={applyCard.countdown?.end_at ? applyCard.countdown?.loop_minutes : null}
                  />
                )}
                {renderActionButton()}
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
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* 관련 전자책 */}
      {!secret && relatedEbooks.length > 0 && (
        <section className="w-full bg-white py-12 border-t border-gray-100">
          <div className="max-w-[1200px] mx-auto px-5">
            <h2 className="text-xl font-bold text-gray-900 mb-6">관련 전자책</h2>
            <div className="grid grid-cols-4 max-md:grid-cols-2 max-sm:grid-cols-1 gap-5">
              {relatedEbooks.map((re) => (
                <Link
                  key={re.id}
                  to={`/ebook/${re.id}`}
                  onClick={blockIfClosed('ebook', re.close_date)}
                  className="no-underline group"
                >
                  <div className="bg-gray-100 rounded-xl aspect-[3/4] flex items-center justify-center mb-3 overflow-hidden">
                    {re.thumbnail_url ? (
                      <img src={re.thumbnail_url} alt={re.title} className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300" />
                    ) : (
                      <span className="text-xs text-gray-400">표지</span>
                    )}
                  </div>
                  <p className="text-sm font-bold whitespace-pre-line leading-snug mb-1 line-clamp-2 text-gray-900">
                    {re.title}
                  </p>
                  <p className="text-xs text-gray-500">
                    {re.is_free ? '무료' : re.sale_price ? `${re.sale_price.toLocaleString()}원` : '-'}
                  </p>
                </Link>
              ))}
            </div>
          </div>
        </section>
      )}

      {/* 환불규정 */}
      {ebook.refund_policy && ebook.refund_policy.trim() && (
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
                <div className="refund-policy-content" dangerouslySetInnerHTML={{ __html: ebook.refund_policy }} />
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
                    <p>전자책: <span className="font-medium text-gray-900">{ebook.title}</span></p>
                    <p>결제 금액: <span className="font-bold text-gray-900">{price.toLocaleString()}원</span></p>

                    {/* 이 전자책에 적용 가능한 쿠폰만 노출 */}
                    <CouponSelector
                      coupons={myCoupons.filter((c) => {
                        if (c.applies_to === 'all') return true
                        if (c.applies_to === 'ebook') return c.ebook_id == null || c.ebook_id === ebook.id
                        return false
                      })}
                      selected={selectedCoupon}
                      onSelect={setSelectedCoupon}
                      price={price}
                    />

                    {selectedCoupon && <p>할인 적용: <span className="font-bold text-[#2ED573]">-{couponDiscount.toLocaleString()}원</span></p>}
                    <p>최종 결제: <span className="font-bold text-gray-900">{finalPrice.toLocaleString()}원</span></p>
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
                        {purchasing ? '처리 중...' : '무료로 구매하기'}
                      </button>
                    ) : payMethod === 'toss' ? (
                      <button
                        onClick={() => handleTossPayment(ebook.id, ebook.title, finalPrice)}
                        disabled={tossLoading}
                        className="flex-1 rounded-xl bg-blue-600 py-3 text-sm font-bold text-white cursor-pointer border-none disabled:opacity-50 disabled:cursor-not-allowed"
                      >
                        {tossLoading ? '결제 준비 중...' : `${finalPrice.toLocaleString()}원 카드 결제`}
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

      {/* 받은 직후 오픈채팅 안내 창 */}
      {ebook && (
        <AfterPurchaseLinkModal
          url={afterPurchaseLink}
          onClose={() => setAfterPurchaseLink(null)}
          itemLabel="전자책"
          title={isFree ? '전자책이 등록됐어요!' : '구매가 완료됐어요!'}
          tracking={{
            contentId: buildContentId('ebook', ebook.id),
            contentName: ebook.title,
            instructorName: ebook.instructor?.name ?? null,
            email: profile?.email,
            phone: profile?.phone,
          }}
        />
      )}
    </>
  )
}

export default EbookDetailPage
