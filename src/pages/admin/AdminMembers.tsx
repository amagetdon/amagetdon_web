import { useState, useEffect, useMemo } from 'react'
import { useSearchParams } from 'react-router-dom'
import toast from 'react-hot-toast'
import { withTimeout } from '../../lib/fetchWithTimeout'
import { toLocalDateStr } from '../../lib/dateUtils'
import { useVisibilityRefresh } from '../../hooks/useVisibilityRefresh'
import { Dialog, DialogPanel, DialogTitle, Combobox, ComboboxInput, ComboboxButton, ComboboxOptions, ComboboxOption } from '@headlessui/react'
import AdminLayout from '../../components/admin/AdminLayout'
import ConfirmDialog from '../../components/admin/ConfirmDialog'
import { supabase } from '../../lib/supabase'
import { fetchAllRows } from '../../lib/fetchAllRows'
import { useAuth } from '../../contexts/AuthContext'
import { webhookService } from '../../services/webhookService'
import { webhookScheduleService } from '../../services/webhookScheduleService'
import { billingService, type NewsletterSubscription } from '../../services/billingService'
import { addMonthsKst } from '../../utils/period'
import { ebookProgressService, progressPercent, READING_LOG_NOTE, type EbookReadingProgress } from '../../services/ebookProgressService'
import { reconcileService, type PartialPreview, type PartialResult } from '../../services/reconcileService'
import type { Profile, PointLog, Coupon } from '../../types'

interface MemberWithPurchases extends Profile {
  purchaseCount: number
  totalSpent: number
}

export default function AdminMembers() {
  const { user } = useAuth()
  const [searchParams, setSearchParams] = useSearchParams()
  const [members, setMembers] = useState<MemberWithPurchases[]>([])
  const [loading, setLoading] = useState(true)
  const [search, setSearch] = useState('')
  const [memberTab, setMemberTab] = useState<'all' | 'email' | 'kakao' | 'google' | 'guest'>('all')
  const [page, setPage] = useState(0)
  const [viewing, setViewing] = useState<MemberWithPurchases | null>(null)
  const [purchases, setPurchases] = useState<{ id: number; title: string; original_price: number | null; price: number; purchased_at: string; expires_at: string | null; coupon_id: number | null; payment_method: string | null; payment_key: string | null; course_id: number | null; ebook_id: number | null; board_instructor_id?: number | null }[]>([])
  const [roleTarget, setRoleTarget] = useState<{ id: string; name: string; newRole: 'user' | 'admin' } | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<{ id: string; name: string; email: string } | null>(null)
  const [deleting, setDeleting] = useState(false)
  const [addOpen, setAddOpen] = useState(false)
  const [addSaving, setAddSaving] = useState(false)
  const [addForm, setAddForm] = useState({ name: '', email: '', phone: '', password: '' })
  const [pointLogs, setPointLogs] = useState<PointLog[]>([])
  const [pointForm, setPointForm] = useState({ amount: '', memo: '', type: 'charge' as 'charge' | 'deduct' })
  const [pointSubmitting, setPointSubmitting] = useState(false)
  const [memberCoupons, setMemberCoupons] = useState<{ claim_id: number; coupon: Coupon; used_at: string | null; claimed_at: string }[]>([])
  // 뉴스레터 정기구독(빌링) — 환불과 별개로 자동갱신만 끊는 관리자 해지
  const [memberSubs, setMemberSubs] = useState<NewsletterSubscription[]>([])
  const [subCancelTarget, setSubCancelTarget] = useState<number | null>(null)
  const [subCanceling, setSubCanceling] = useState(false)
  const [grantOpen, setGrantOpen] = useState(false)
  const [grantType, setGrantType] = useState<'course' | 'ebook' | 'board'>('course')
  const [grantItemId, setGrantItemId] = useState('')
  // 뉴스레터 부여: 강사 구독권(개월, 자동갱신 없음) 또는 글 단건(영구 열람)
  const [boardGrantKind, setBoardGrantKind] = useState<'sub' | 'post'>('sub')
  const [grantMonths, setGrantMonths] = useState('1')
  const [grantQuery, setGrantQuery] = useState('')
  const [grantDays, setGrantDays] = useState('365')
  // 수강 기간 산정 방식: deadline=강의 마감일 기준 / days=일(day) / date=만료 날짜 직접 지정
  const [grantMode, setGrantMode] = useState<'deadline' | 'days' | 'date'>('deadline')
  const [grantDate, setGrantDate] = useState('')
  const [grantSaving, setGrantSaving] = useState(false)
  // 일괄 부여(여러 회원 선택)
  const [bulkGrantOpen, setBulkGrantOpen] = useState(false)
  const [bulkMemberQuery, setBulkMemberQuery] = useState('')
  const [bulkSelectedIds, setBulkSelectedIds] = useState<Set<string>>(new Set())
  // 엑셀로 회원 고르기 결과 — 파일 이름, 파일 안 사람 수, 찾은 회원 수, 못 찾은 값, 같은 연락처 계정이 여럿이던 건수
  const [bulkExcel, setBulkExcel] = useState<{ fileName: string; total: number; matched: number; unmatched: string[]; multi: number } | null>(null)
  const [bulkExcelReading, setBulkExcelReading] = useState(false)
  const [allCourses, setAllCourses] = useState<{ id: number; title: string; duration_days: number; enrollment_deadline: string | null }[]>([])
  const [allEbooks, setAllEbooks] = useState<{ id: number; title: string; duration_days: number }[]>([])
  const [allBoardInstructors, setAllBoardInstructors] = useState<{ id: number; name: string; newsletter_price: number | null; newsletter_months: number }[]>([])
  const [allBoardPosts, setAllBoardPosts] = useState<{ id: number; title: string; instructor_name: string | null }[]>([])
  const [refundTarget, setRefundTarget] = useState<{ id: number; title: string; price: number; coupon_id: number | null; payment_method: string | null; payment_key: string | null; course_id: number | null; ebook_id: number | null } | null>(null)
  const [refundRestoreCoupon, setRefundRestoreCoupon] = useState(true)
  const [refunding, setRefunding] = useState(false)
  const [pointLogPage, setPointLogPage] = useState(0)
  const [purchasePage, setPurchasePage] = useState(0)
  const [couponPage, setCouponPage] = useState(0)
  // 전자책 읽음 기록(10/19) — 전자책 id → 진도
  const [ebookReading, setEbookReading] = useState<Map<number, EbookReadingProgress>>(new Map())
  const [progressRecords, setProgressRecords] = useState<{ id: number; is_completed: boolean; completed_at: string | null; last_watched_at: string; course: { id: number; title: string } | null; curriculum_item: { id: number; label: string; week: number | null } | null }[]>([])
  const [memberReviews, setMemberReviews] = useState<{ id: number; title: string; content: string; rating: number; created_at: string; course: { id: number; title: string } | null }[]>([])
  const [progressPage, setProgressPage] = useState(0)
  const [reviewsPage, setReviewsPage] = useState(0)

  const fetchData = async () => {
    try {
      // 처음 열 때만 로딩 표시 — 부여·포인트 등 작업 뒤 새로고침은 화면을 비우지 않고 조용히 갱신
      if (members.length === 0) setLoading(true)

      // 회원 + 회원별 구매 수·결제 합계를 DB 에서 한 번에 (RPC admin_members_overview).
      // 예전엔 회원·구매를 1,000행씩 13번 나눠 받아 합산해 열 때 수 초 걸렸다. 함수가 아직 없으면 아래 예전 방식으로.
      const { data: overview, error: overviewError } = await withTimeout(Promise.resolve(supabase.rpc('admin_members_overview')), 30000)
      if (!overviewError && Array.isArray(overview)) {
        setMembers(overview as unknown as MemberWithPurchases[])
        return
      }

      // 회원·구매가 1,000명/건을 넘으므로 끝까지 모은다 (lib/fetchAllRows) — 예전엔 최근 가입 1,000명만 목록에 나왔음
      const { data: profiles, error: profileError } = await withTimeout(fetchAllRows((from, to) => supabase
        .from('profiles')
        .select('*')
        .order('created_at', { ascending: false })
        .order('id')
        .range(from, to)), 30000)
      if (profileError) throw profileError

      const { data: purchaseData } = await withTimeout(fetchAllRows((from, to) => supabase
        .from('purchases')
        .select('user_id, price')
        .order('id')
        .range(from, to)), 30000)

      const purchaseMap = new Map<string, { count: number; total: number }>()
      if (purchaseData) {
        for (const p of purchaseData as { user_id: string; price: number }[]) {
          const prev = purchaseMap.get(p.user_id) || { count: 0, total: 0 }
          purchaseMap.set(p.user_id, { count: prev.count + 1, total: prev.total + p.price })
        }
      }

      const membersWithPurchases = (profiles as Profile[]).map((profile) => {
        const pData = purchaseMap.get(profile.id) || { count: 0, total: 0 }
        return { ...profile, purchaseCount: pData.count, totalSpent: pData.total }
      })

      setMembers(membersWithPurchases)
    } catch {
      toast.error('회원 데이터를 불러오는데 실패했습니다.')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => { fetchData() }, [])
  useVisibilityRefresh(fetchData)

  // URL 쿼리에 user=:id 있으면 해당 회원 모달 자동 오픈
  useEffect(() => {
    const userId = searchParams.get('user')
    if (!userId || members.length === 0 || viewing?.id === userId) return
    const target = members.find((m) => m.id === userId)
    if (target) handleViewMember(target)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams, members])


  const handleViewMember = async (member: MemberWithPurchases) => {
    setViewing(member)
    setPointForm({ amount: '', memo: '', type: 'charge' })
    setPointLogPage(0)
    setPurchasePage(0)
    setCouponPage(0)
    setProgressPage(0)
    setReviewsPage(0)
    setMemberCoupons([])
    setProgressRecords([])
    setEbookReading(new Map())
    ebookProgressService.listForUser(member.id).then((rows) => setEbookReading(new Map(rows.map((r) => [r.ebook_id, r])))).catch(() => {})
    setMemberReviews([])
    setMemberSubs([])
    setSubCancelTarget(null)
    billingService.getMySubscriptions(member.id).then(setMemberSubs).catch(() => setMemberSubs([]))
    const [purchaseRes, pointLogRes, couponRes, progressRes, reviewRes] = await Promise.all([
      supabase
        .from('purchases')
        .select('id, title, original_price, price, purchased_at, expires_at, coupon_id, payment_method, payment_key, course_id, ebook_id, board_instructor_id')
        .eq('user_id', member.id)
        .order('purchased_at', { ascending: false }),
      supabase
        .from('point_logs')
        .select('*')
        .eq('user_id', member.id)
        .order('created_at', { ascending: false })
        .limit(20),
      supabase
        .from('coupon_claims')
        .select('id, coupon_id, used_at, claimed_at, coupons(*)')
        .eq('user_id', member.id)
        .order('claimed_at', { ascending: false }),
      supabase
        .from('course_progress')
        .select('id, is_completed, completed_at, last_watched_at, course:courses(id, title), curriculum_item:curriculum_items(id, label, week)')
        .eq('user_id', member.id)
        .order('last_watched_at', { ascending: false })
        .limit(50),
      supabase
        .from('reviews')
        .select('id, title, content, rating, created_at, course:courses(id, title)')
        .eq('user_id', member.id)
        .order('created_at', { ascending: false }),
    ])
    setPurchases((purchaseRes.data as typeof purchases) || [])
    setPointLogs((pointLogRes.data as PointLog[]) || [])
    setMemberCoupons(
      (couponRes.data ?? []).map((d: { id: number; coupon_id: number; used_at: string | null; claimed_at: string; coupons: Coupon }) => ({
        claim_id: d.id,
        coupon: d.coupons,
        used_at: d.used_at,
        claimed_at: d.claimed_at,
      }))
    )
    setProgressRecords((progressRes.data as typeof progressRecords) || [])
    setMemberReviews((reviewRes.data as typeof memberReviews) || [])
  }

  // 강의/전자책/뉴스레터 목록 로드 (최초 1회)
  const loadGrantItems = async () => {
    if (allCourses.length > 0) return
    const [c, e, bi, bp] = await Promise.all([
      supabase.from('courses').select('id, title, duration_days, enrollment_deadline').order('sort_order'),
      supabase.from('ebooks').select('id, title, duration_days').order('sort_order'),
      supabase.from('instructors').select('id, name, newsletter_price, newsletter_months').order('sort_order'),
      // 유료 글만 — 무료 글은 부여할 열람권이 없다. (board_posts 직접 SELECT 는 관리자 전용 RLS)
      supabase.from('board_posts').select('id, title, instructor:instructors(name)').eq('is_published', true).eq('is_paid', true).order('created_at', { ascending: false }),
    ])
    setAllCourses((c.data ?? []) as { id: number; title: string; duration_days: number; enrollment_deadline: string | null }[])
    setAllEbooks((e.data ?? []) as { id: number; title: string; duration_days: number }[])
    setAllBoardInstructors((bi.data ?? []) as { id: number; name: string; newsletter_price: number | null; newsletter_months: number }[])
    setAllBoardPosts(((bp.data ?? []) as { id: number; title: string; instructor: { name: string } | { name: string }[] | null }[]).map((p) => ({
      id: p.id,
      title: p.title,
      instructor_name: (Array.isArray(p.instructor) ? p.instructor[0]?.name : p.instructor?.name) ?? null,
    })))
  }

  // 강의/전자책·기간 선택 상태 초기화 (모달 공통)
  const resetGrantFields = () => {
    setGrantType('course')
    setGrantItemId('')
    setGrantQuery('')
    setGrantDays('365')
    setGrantMode('deadline')
    setGrantDate('')
    setBoardGrantKind('sub')
    setGrantMonths('1')
  }

  // 수기 부여 모달(1인) 열기
  const openGrantModal = async () => {
    setGrantOpen(true)
    resetGrantFields()
    await loadGrantItems()
  }

  // 일괄 부여 모달(여러 회원) 열기
  const openBulkGrantModal = async () => {
    setBulkGrantOpen(true)
    setBulkSelectedIds(new Set())
    setBulkMemberQuery('')
    setBulkExcel(null)
    resetGrantFields()
    await loadGrantItems()
  }

  // 엑셀·CSV 의 연락처(또는 이메일)로 회원을 찾아 선택한다. 열 이름·순서는 상관없이 칸 안의 전화번호·이메일을 읽는다.
  // 연락처가 같은 계정이 여럿이면 이메일이 맞는 계정, 없으면 가장 최근에 가입한 계정을 고른다.
  const handleBulkExcel = async (file: File) => {
    setBulkExcelReading(true)
    try {
      const XLSX = await import('xlsx')
      const wb = XLSX.read(await file.arrayBuffer())
      const sheet = wb.Sheets[wb.SheetNames[0]]
      const table = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, raw: false, defval: '' })
      const normPhone = (v: unknown): string | null => {
        let d = String(v ?? '').replace(/\D/g, '')
        if (d.startsWith('82')) d = `0${d.slice(2)}`
        if (/^1[016789]\d{7,8}$/.test(d)) d = `0${d}` // 엑셀이 맨 앞 0 을 지운 번호
        return /^01[016789]\d{7,8}$/.test(d) ? d : null
      }
      const normEmail = (v: unknown): string | null => {
        const t = String(v ?? '').trim().toLowerCase()
        return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(t) ? t : null
      }
      const byPhone = new Map<string, MemberWithPurchases[]>()
      const byEmail = new Map<string, MemberWithPurchases>()
      for (const m of members) {
        const p = normPhone(m.phone)
        if (p) byPhone.set(p, [...(byPhone.get(p) ?? []), m])
        const e = normEmail(m.email)
        if (e && !byEmail.has(e)) byEmail.set(e, m)
      }
      const found = new Set<string>()
      const unmatched: string[] = []
      const seen = new Set<string>()
      let total = 0
      let multi = 0
      for (const row of table as unknown[][]) {
        let phone: string | null = null
        let email: string | null = null
        for (const cell of row) {
          phone = phone ?? normPhone(cell)
          email = email ?? normEmail(cell)
        }
        const key = phone ?? email
        if (!key || seen.has(key)) continue // 연락처·이메일이 없는 줄(제목 줄 등)과 같은 사람 중복은 건너뜀
        seen.add(key)
        total += 1
        const list = phone ? byPhone.get(phone) ?? [] : []
        let hit: MemberWithPurchases | undefined
        if (list.length === 1) hit = list[0]
        else if (list.length > 1) {
          multi += 1
          hit = list.find((m) => email && normEmail(m.email) === email)
            ?? [...list].sort((a, b) => String(b.created_at ?? '').localeCompare(String(a.created_at ?? '')))[0]
        } else if (email) hit = byEmail.get(email)
        if (hit) found.add(hit.id)
        else unmatched.push(phone ? `${phone.slice(0, 3)}-${phone.slice(3, -4)}-${phone.slice(-4)}` : (email as string))
      }
      if (total === 0) { toast.error('파일에서 전화번호나 이메일을 찾지 못했어요.'); return }
      setBulkSelectedIds((prev) => new Set([...prev, ...found]))
      setBulkExcel({ fileName: file.name, total, matched: found.size, unmatched, multi })
      toast.success(`${total.toLocaleString()}명 중 ${found.size.toLocaleString()}명을 찾아 선택했어요.`)
    } catch {
      toast.error('파일을 읽지 못했어요. 엑셀(.xlsx)이나 CSV 파일인지 확인해 주세요.')
    } finally {
      setBulkExcelReading(false)
    }
  }

  const toggleBulkMember = (id: string) => {
    setBulkSelectedIds((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  // 선택된 모드에 따라 expires_at(ISO) 계산. null = 무제한.
  const computeGrantExpiry = (): string | null => {
    const itemId = Number(grantItemId)
    const items = grantType === 'course' ? allCourses : allEbooks
    const item = items.find((i) => i.id === itemId)
    if (grantMode === 'deadline') {
      const courseItem = item as { duration_days?: number; enrollment_deadline?: string | null } | undefined
      // 신청·결제와 같은 규칙: 마감일이 있으면 마감일부터, 없으면 지금부터 다시보기 일수 (0 이면 무제한)
      if (!courseItem?.duration_days || courseItem.duration_days <= 0) return null
      const base = courseItem.enrollment_deadline ? new Date(courseItem.enrollment_deadline).getTime() : Date.now()
      return new Date(base + courseItem.duration_days * 86400000).toISOString()
    }
    if (grantMode === 'days') {
      const days = Number(grantDays)
      return days > 0 ? new Date(Date.now() + days * 86400000).toISOString() : null
    }
    // date: 지정 날짜의 그날 끝(23:59:59)까지 유효
    return grantDate ? new Date(`${grantDate}T23:59:59`).toISOString() : null
  }

  const handleGrant = async () => {
    if (!viewing || !grantItemId) { toast.error('항목을 선택해주세요.'); return }
    if (grantType !== 'board' && grantMode === 'date' && !grantDate) { toast.error('만료 날짜를 선택해주세요.'); return }
    setGrantSaving(true)
    try {
      const itemId = Number(grantItemId)

      // ── 뉴스레터: 강사 구독권(개월, 자동갱신 없음) 또는 글 단건(영구) ──
      if (grantType === 'board') {
        if (boardGrantKind === 'sub') {
          const ins = allBoardInstructors.find((i) => i.id === itemId)
          if (!ins) { toast.error('강사를 선택해주세요.'); return }
          const months = Math.max(1, Number(grantMonths) || 1)
          // 유효 구독이 남아 있으면 그 만료일부터 이어서 연장 (결제 흐름과 동일 규칙)
          const { data: cur } = await supabase
            .from('purchases')
            .select('expires_at')
            .eq('user_id', viewing.id)
            .eq('board_instructor_id', ins.id)
            .not('expires_at', 'is', null)
            .order('expires_at', { ascending: false })
            .limit(1)
            .maybeSingle<{ expires_at: string | null }>()
          const curMs = cur?.expires_at ? new Date(cur.expires_at).getTime() : 0
          const expiresAt = addMonthsKst(new Date(Math.max(Date.now(), curMs)), months).toISOString()
          const { error } = await supabase.from('purchases').insert({
            user_id: viewing.id,
            board_instructor_id: ins.id,
            title: `[뉴스레터 구독] ${ins.name} ${months}개월`,
            price: 0,
            expires_at: expiresAt,
          } as never)
          if (error) throw error
          toast.success(`${ins.name} 뉴스레터 구독권 ${months}개월이 부여되었습니다. (~${formatDate(expiresAt)})`)
        } else {
          const post = allBoardPosts.find((p) => p.id === itemId)
          if (!post) { toast.error('글을 선택해주세요.'); return }
          const { error } = await supabase.from('purchases').insert({
            user_id: viewing.id,
            board_post_id: post.id,
            title: `[뉴스레터] ${post.title}`,
            price: 0,
            expires_at: null,
          } as never)
          if (error) throw error
          toast.success(`"${post.title}" 글 열람권(영구)이 부여되었습니다.`)
        }
        setGrantOpen(false)
        await handleViewMember(viewing)
        return
      }

      const items = grantType === 'course' ? allCourses : allEbooks
      const item = items.find((i) => i.id === itemId)
      const expiresAt = computeGrantExpiry()

      const { error } = await supabase.from('purchases').insert({
        user_id: viewing.id,
        course_id: grantType === 'course' ? itemId : null,
        ebook_id: grantType === 'ebook' ? itemId : null,
        title: item?.title || '',
        price: 0,
        expires_at: expiresAt,
      } as never)
      if (error) throw error

      toast.success(`${item?.title} 수강권이 부여되었습니다.`)
      setGrantOpen(false)
      await handleViewMember(viewing)
    } catch {
      toast.error('부여에 실패했습니다.')
    } finally {
      setGrantSaving(false)
    }
  }

  // 여러 회원에게 한 번에 부여 (이미 보유한 회원은 중복 부여하지 않고 건너뜀)
  const handleBulkGrant = async () => {
    if (bulkSelectedIds.size === 0) { toast.error('회원을 선택해주세요.'); return }
    if (!grantItemId) { toast.error('항목을 선택해주세요.'); return }
    if (grantMode === 'date' && !grantDate) { toast.error('만료 날짜를 선택해주세요.'); return }
    setGrantSaving(true)
    try {
      const itemId = Number(grantItemId)
      const items = grantType === 'course' ? allCourses : allEbooks
      const item = items.find((i) => i.id === itemId)
      const expiresAt = computeGrantExpiry()
      const idsArr = Array.from(bulkSelectedIds)

      // 이미 같은 강의/전자책을 보유한 회원 제외
      // 인원이 많으면 주소가 너무 길어지므로 100명씩 나눠 확인한다
      const already = new Set<string>()
      for (let i = 0; i < idsArr.length; i += 100) {
        const { data: existing, error: exErr } = await supabase
          .from('purchases')
          .select('user_id')
          .eq(grantType === 'course' ? 'course_id' : 'ebook_id', itemId)
          .in('user_id', idsArr.slice(i, i + 100))
        if (exErr) throw exErr
        for (const r of (existing ?? []) as { user_id: string }[]) already.add(r.user_id)
      }
      const targets = idsArr.filter((uid) => !already.has(uid))

      if (targets.length === 0) {
        toast('선택한 회원 모두 이미 보유 중입니다.')
        return
      }

      const rows = targets.map((uid) => ({
        user_id: uid,
        course_id: grantType === 'course' ? itemId : null,
        ebook_id: grantType === 'ebook' ? itemId : null,
        title: item?.title || '',
        price: 0,
        expires_at: expiresAt,
      }))
      // 500명씩 나눠 넣는다. 중간에 실패하면 거기까지 들어간 인원을 알려 준다(다시 누르면 이미 받은 사람은 건너뜀)
      let done = 0
      for (let i = 0; i < rows.length; i += 500) {
        const { error } = await supabase.from('purchases').insert(rows.slice(i, i + 500) as never)
        if (error) {
          toast.error(`${done.toLocaleString()}명까지 부여하고 멈췄어요. 다시 누르면 남은 인원만 부여됩니다.`)
          await fetchData()
          return
        }
        done += Math.min(500, rows.length - i)
      }

      const skipped = idsArr.length - targets.length
      toast.success(`${targets.length}명에게 "${item?.title}" 수강권 부여 완료${skipped > 0 ? ` (${skipped}명 보유 중 제외)` : ''}`)
      setBulkGrantOpen(false)
      await fetchData()
    } catch {
      toast.error('부여에 실패했습니다.')
    } finally {
      setGrantSaving(false)
    }
  }

  // 정기결제(자동갱신) 해지 — 환불과 별개. 이미 결제된 기간의 열람권은 만료일까지 유지된다.
  const handleCancelMemberSub = async (sub: NewsletterSubscription) => {
    if (!viewing || subCanceling) return
    try {
      setSubCanceling(true)
      await billingService.cancelSubscription(sub.instructor_id, viewing.id)
      toast.success('정기결제가 해지되었습니다. 이미 결제된 기간은 만료일까지 유지됩니다.')
      setSubCancelTarget(null)
      const fresh = await billingService.getMySubscriptions(viewing.id).catch(() => [] as NewsletterSubscription[])
      setMemberSubs(fresh)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '해지에 실패했습니다.')
    } finally {
      setSubCanceling(false)
    }
  }

  const handleRefund = async () => {
    if (!viewing || !refundTarget || !user || refunding) return
    setRefunding(true)
    try {
      const isToss = refundTarget.payment_method === 'toss' && refundTarget.payment_key
      // 링크페이·무통장은 돈이 사이트 밖(토스 링크페이·계좌)에서 오갔으므로 포인트로 돌려주지 않는다 — 환불은 해당 경로에서 직접
      const isExternal = ['linkpay', 'bank', 'cash'].includes(refundTarget.payment_method ?? '')
      const refundPoints = !isToss && !isExternal ? refundTarget.price : 0

      // 카드 결제인 경우 토스 결제 취소
      if (isToss) {
        const { data, error: cancelError } = await supabase.functions.invoke('cancel-payment', {
          body: { paymentKey: refundTarget.payment_key, cancelReason: `${refundTarget.title} 환불` },
        })
        if (cancelError || data?.error) {
          throw new Error(data?.error || cancelError?.message || '카드 결제 취소에 실패했습니다.')
        }
      }

      // 1. 구매 삭제
      const { error } = await supabase.from('purchases').delete().eq('id', refundTarget.id)
      if (error) throw error

      // 2. 포인트 환불 (포인트 결제인 경우만)
      if (refundPoints > 0) {
        await supabase.rpc('admin_add_points', { user_id_input: viewing.id, amount_input: refundPoints } as never)
        await supabase.rpc('admin_insert_point_log', {
          p_user_id: viewing.id,
          p_amount: refundPoints,
          p_balance: viewing.points + refundPoints,
          p_type: 'refund',
          p_memo: `${refundTarget.title} 환불`,
        } as never)
      }

      // 3. 쿠폰 복구 (해당 구매에 사용된 쿠폰)
      if (refundRestoreCoupon && refundTarget.coupon_id) {
        await supabase
          .from('coupon_claims')
          .update({ used_at: null } as never)
          .eq('user_id', viewing.id)
          .eq('coupon_id', refundTarget.coupon_id)
      }

      // 4. 수강/구매 적립 포인트 회수 (강의·전자책 공통)
      let rewardDeducted = 0
      if (refundTarget.course_id || refundTarget.ebook_id) {
        const table = refundTarget.course_id ? 'courses' : 'ebooks'
        const targetId = refundTarget.course_id ?? refundTarget.ebook_id!
        const { data: row } = await supabase
          .from(table).select('reward_points').eq('id', targetId).maybeSingle()
        const reward = (row as { reward_points?: number } | null)?.reward_points ?? 0
        if (reward > 0) {
          await supabase.rpc('admin_add_points', { user_id_input: viewing.id, amount_input: -reward } as never)
          await supabase.rpc('admin_insert_point_log', {
            p_user_id: viewing.id,
            p_amount: -reward,
            p_balance: viewing.points + refundPoints - reward,
            p_type: 'deduct',
            p_memo: `${refundTarget.title} 수강 적립 회수`,
          } as never)
          rewardDeducted = reward
        }
      }

      const msgs = [`${refundTarget.title} 환불 완료`]
      if (isToss) {
        msgs.push('카드 결제 취소')
      } else if (isExternal) {
        msgs.push('결제 금액은 링크페이·계좌에서 직접 환불해 주세요')
      } else if (refundPoints > 0) {
        msgs.push(`+${refundPoints.toLocaleString()}P`)
      }
      if (rewardDeducted > 0) msgs.push(`적립 회수 -${rewardDeducted.toLocaleString()}P`)
      if (refundRestoreCoupon && refundTarget.coupon_id) msgs.push('쿠폰 복구됨')
      toast.success(msgs.join(' · '))

      // 환불 웹훅
      webhookService.fireRefund({
        userId: viewing.id,
        user_email: viewing.email || '',
        user_name: viewing.name || '',
        user_phone: viewing.phone || '',
        title: refundTarget.title,
        price: refundTarget.price,
        type: refundTarget.course_id ? 'course' : 'ebook',
        productId: refundTarget.course_id ?? refundTarget.ebook_id ?? null,
        paymentId: refundTarget.id,
      }).catch(() => {})
      // 미발송 예약 알림톡 취소
      const productId = refundTarget.course_id ?? refundTarget.ebook_id
      if (productId) {
        webhookScheduleService.cancelForUserScope(viewing.id, refundTarget.course_id ? 'course' : 'ebook', productId).catch(() => {})
      }

      const pointsChange = refundPoints - rewardDeducted
      setRefundTarget(null)
      setRefundRestoreCoupon(true)
      await handleViewMember({ ...viewing, points: viewing.points + pointsChange })
      await fetchData()
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '환불에 실패했습니다.')
    } finally {
      setRefunding(false)
    }
  }

  // 수강 기간 수정 — 구매 행은 그대로 두고 만료일만 바꾼다 (RPC admin_set_purchase_expiry, 이력은 purchase_audit_logs).
  // 예전엔 수정 수단이 없어 '삭제 → 0원 재부여'로 기간을 고치다 결제 금액이 매출에서 사라졌다(2026-10-14).
  const [expiryTarget, setExpiryTarget] = useState<{ id: number; title: string; expires_at: string | null } | null>(null)
  const [expiryDate, setExpiryDate] = useState('')
  const [expiryUnlimited, setExpiryUnlimited] = useState(false)
  const [expirySaving, setExpirySaving] = useState(false)

  // 구매 금액 수정(10/21) — 토스 부분취소처럼 사이트에 반영되지 않은 금액을 고칠 때. 사유 필수, 감사 로그(price_change)에 남는다.
  const [priceTarget, setPriceTarget] = useState<{ id: number; title: string; price: number } | null>(null)
  const [priceValue, setPriceValue] = useState('')
  const [priceReason, setPriceReason] = useState('')
  const [priceSaving, setPriceSaving] = useState(false)
  // 부분 환불(10/26) — 토스 카드 결제만. 토스 부분취소 후 사이트 금액을 토스 남은 금액으로 맞춘다(수강권·기간 그대로).
  const [partialTarget, setPartialTarget] = useState<{ id: number; title: string; price: number } | null>(null)
  const [partialInfo, setPartialInfo] = useState<PartialPreview | null>(null)
  const [partialLoadError, setPartialLoadError] = useState<string | null>(null)
  const [partialAmount, setPartialAmount] = useState('')
  const [partialReason, setPartialReason] = useState('')
  const [partialConfirm, setPartialConfirm] = useState(false)
  const [partialSaving, setPartialSaving] = useState(false)
  const [partialIdem, setPartialIdem] = useState('')
  const [partialDone, setPartialDone] = useState<PartialResult | null>(null)
  const openPartial = (p: { id: number; title: string; price: number }) => {
    setPartialTarget(p); setPartialInfo(null); setPartialLoadError(null); setPartialAmount(''); setPartialReason('')
    setPartialConfirm(false); setPartialDone(null)
    // 창을 열 때 요청 번호를 한 번 만든다 — 저장을 두 번 눌러도 토스는 같은 요청으로 보고 한 번만 취소한다
    setPartialIdem(`pr_${p.id}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`)
    reconcileService.partialPreview(p.id).then(setPartialInfo).catch((e) => setPartialLoadError(e instanceof Error ? e.message : '토스 조회에 실패했습니다.'))
  }
  const partialAmountNum = Number(partialAmount.replace(/[^0-9]/g, '')) || 0
  const partialCheck = (): string | null => {
    if (!partialInfo) return '토스 조회가 끝나지 않았습니다.'
    if (partialInfo.toss_status !== 'DONE' && partialInfo.toss_status !== 'PARTIAL_CANCELED') return `토스 결제 상태가 '${partialInfo.toss_status ?? '알 수 없음'}'이라 부분 환불할 수 없습니다.`
    if (partialAmountNum <= 0) return '환불 금액을 입력해주세요.'
    if (partialAmountNum > partialInfo.toss_balance) return `남은 금액(${partialInfo.toss_balance.toLocaleString()}원)보다 많이 환불할 수 없습니다.`
    if (!partialReason.trim()) return '사유를 입력해주세요.'
    return null
  }
  const runPartialRefund = async () => {
    if (!partialTarget || partialSaving) return
    const err = partialCheck()
    if (err) { toast.error(err); return }
    setPartialSaving(true)
    try {
      const r = await reconcileService.partialRefund(partialTarget.id, partialAmountNum, partialReason.trim(), partialIdem)
      setPartialDone(r)
      setPartialConfirm(false)
      if (r.site_updated && r.site_price != null) {
        setPurchases((prev) => prev.map((p) => (p.id === partialTarget.id
          ? { ...p, price: r.site_price!, original_price: p.original_price == null || p.original_price === p.price ? r.site_price! : p.original_price }
          : p)))
        toast.success(`${r.refunded.toLocaleString()}원을 환불했고, 사이트 금액을 ${r.site_price.toLocaleString()}원으로 맞췄습니다.`)
      } else {
        toast.error('토스 환불은 됐지만 사이트 금액은 바뀌지 않았습니다. 링크페이·무통장 > 결제 대조에서 \'맞추기\'를 눌러 주세요.', { duration: 10000 })
      }
    } catch (e) {
      toast.error(e instanceof Error ? e.message : '부분 환불에 실패했습니다.')
      setPartialConfirm(false)
    } finally {
      setPartialSaving(false)
    }
  }

  const handleSavePrice = async () => {
    if (!priceTarget || priceSaving) return
    const next = Number(priceValue.replace(/[^0-9]/g, ''))
    if (!priceValue.trim() || !Number.isFinite(next) || next < 0) { toast.error('금액을 숫자로 입력해주세요.'); return }
    if (!priceReason.trim()) { toast.error('사유를 입력해주세요.'); return }
    setPriceSaving(true)
    try {
      const { changed } = await reconcileService.setPrice(priceTarget.id, next, priceReason.trim())
      if (changed) {
        setPurchases((prev) => prev.map((p) => (p.id === priceTarget.id
          ? { ...p, price: next, original_price: p.original_price == null || p.original_price === p.price ? next : p.original_price }
          : p)))
        toast.success(`금액을 ${next.toLocaleString()}원으로 바꿨습니다.`)
      } else {
        toast('금액이 같아 바꾸지 않았습니다.')
      }
      setPriceTarget(null)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '금액 수정에 실패했습니다.')
    } finally {
      setPriceSaving(false)
    }
  }

  const openExpiryEdit = (p: { id: number; title: string; expires_at: string | null }) => {
    setExpiryTarget(p)
    setExpiryUnlimited(!p.expires_at)
    setExpiryDate(p.expires_at ? toLocalDateStr(new Date(p.expires_at)) : '')
  }

  const handleSaveExpiry = async () => {
    if (!expiryTarget || expirySaving) return
    if (!expiryUnlimited && !expiryDate) { toast.error('만료 날짜를 선택해주세요.'); return }
    // 수강권 부여의 '날짜 지정'과 같은 규칙: 그날 끝(23:59:59)까지 유효
    const nextExpires = expiryUnlimited ? null : new Date(`${expiryDate}T23:59:59`).toISOString()
    setExpirySaving(true)
    try {
      const { error } = await supabase.rpc('admin_set_purchase_expiry', { p_purchase_id: expiryTarget.id, p_expires_at: nextExpires } as never)
      if (error) throw error
      setPurchases((prev) => prev.map((p) => (p.id === expiryTarget.id ? { ...p, expires_at: nextExpires } : p)))
      toast.success(nextExpires ? `수강 기간이 ${formatDate(nextExpires)}까지로 변경되었습니다.` : '수강 기간이 무제한으로 변경되었습니다.')
      setExpiryTarget(null)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '수강 기간 변경에 실패했습니다.')
    } finally {
      setExpirySaving(false)
    }
  }

  const [deleteTargetPurchase, setDeleteTargetPurchase] = useState<number | null>(null)

  const handleDeletePurchase = async () => {
    if (!viewing || !deleteTargetPurchase) return
    try {
      const { error } = await supabase.from('purchases').delete().eq('id', deleteTargetPurchase)
      if (error) throw error
      setPurchases((prev) => prev.filter((p) => p.id !== deleteTargetPurchase))
      setDeleteTargetPurchase(null)
      toast.success('구매 내역이 삭제되었습니다.')
    } catch {
      toast.error('삭제에 실패했습니다.')
    }
  }

  // 수강권 이전(12/12) — 계정을 바꾸는 회원에게 구매 행을 지우지 않고 그대로 옮긴다 (RPC admin_transfer_purchase).
  // 예전엔 '삭제 → 새 계정에 0원 부여'로 옮기다 결제 금액이 매출에서 빠졌다(12/11 강의 157).
  const [transferTarget, setTransferTarget] = useState<{ id: number; title: string; price: number } | null>(null)
  const [transferQuery, setTransferQuery] = useState('')
  const [transferTo, setTransferTo] = useState<MemberWithPurchases | null>(null)
  const [transferReason, setTransferReason] = useState('')
  const [transferSaving, setTransferSaving] = useState(false)
  const openTransfer = (p: { id: number; title: string; price: number }) => {
    setTransferTarget(p); setTransferQuery(''); setTransferTo(null); setTransferReason('계정 변경 요청')
  }
  const transferCandidates = useMemo(() => {
    const q = transferQuery.trim().toLowerCase()
    if (q.length < 2) return []
    const qDigits = q.replace(/[^0-9]/g, '')
    return members
      .filter((m) => m.id !== viewing?.id)
      .filter((m) => (m.email ?? '').toLowerCase().includes(q)
        || (m.name ?? '').toLowerCase().includes(q)
        || (qDigits.length >= 4 && (m.phone ?? '').replace(/[^0-9]/g, '').includes(qDigits)))
      .slice(0, 8)
  }, [transferQuery, members, viewing?.id])
  const handleTransfer = async () => {
    if (!transferTarget || !transferTo || transferSaving) return
    if (!transferReason.trim()) { toast.error('이전 사유를 입력해주세요.'); return }
    setTransferSaving(true)
    try {
      const { data, error } = await supabase.rpc('admin_transfer_purchase', {
        p_purchase_id: transferTarget.id, p_to_user: transferTo.id, p_reason: transferReason.trim(),
      } as never)
      if (error) throw new Error(error.message)
      const moved = new Set<number>(((data as { moved_ids?: number[] } | null)?.moved_ids) ?? [transferTarget.id])
      setPurchases((prev) => prev.filter((p) => !moved.has(p.id)))
      toast.success(`${transferTo.name || transferTo.email || '회원'} 계정으로 이전했습니다. 결제 금액·기간은 그대로입니다.`)
      setTransferTarget(null)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '이전에 실패했습니다.')
    } finally {
      setTransferSaving(false)
    }
  }

  const handleDeleteCouponClaim = async (claimId: number) => {
    try {
      const { error } = await supabase.from('coupon_claims').delete().eq('id', claimId)
      if (error) throw error
      setMemberCoupons((prev) => prev.filter((c) => c.claim_id !== claimId))
      toast.success('쿠폰이 회수되었습니다.')
    } catch {
      toast.error('삭제에 실패했습니다.')
    }
  }

  const handlePointSubmit = async () => {
    if (!viewing || !user) return
    const amount = parseInt(pointForm.amount)
    if (!amount || amount <= 0) {
      toast.error('금액을 올바르게 입력해주세요.')
      return
    }

    const actualAmount = pointForm.type === 'deduct' ? -amount : amount
    const newBalance = viewing.points + actualAmount

    if (newBalance < 0) {
      toast.error('차감 후 잔액이 0 미만이 됩니다.')
      return
    }

    setPointSubmitting(true)
    try {
      // 1. 포인트 먼저 변경 (SECURITY DEFINER 함수로 RLS 우회)
      const { error: pointError } = await supabase.rpc('admin_add_points', {
        user_id_input: viewing.id,
        amount_input: actualAmount,
      } as never)
      if (pointError) throw pointError

      // 2. 로그 기록 (SECURITY DEFINER 함수)
      await supabase.rpc('admin_insert_point_log', {
        p_user_id: viewing.id,
        p_amount: actualAmount,
        p_balance: newBalance,
        p_type: pointForm.type,
        p_memo: pointForm.memo || null,
      } as never)

      toast.success(`${amount.toLocaleString()}P ${pointForm.type === 'charge' ? '충전' : '차감'} 완료`)
      // DB에서 최신 포인트 다시 읽기
      const { data: freshProfile } = await supabase.from('profiles').select('points').eq('id', viewing.id).single()
      setViewing({ ...viewing, points: (freshProfile as unknown as Record<string, unknown>)?.points as number ?? newBalance })
      setPointForm({ amount: '', memo: '', type: 'charge' })

      const { data: newLogs } = await supabase
        .from('point_logs')
        .select('*')
        .eq('user_id', viewing.id)
        .order('created_at', { ascending: false })
        .limit(20)
      setPointLogs((newLogs as PointLog[]) || [])
      await fetchData()
    } catch {
      toast.error('포인트 처리에 실패했습니다.')
    } finally {
      setPointSubmitting(false)
    }
  }

  const generatePassword = () => {
    // 사람이 옮겨 적기 좋게 헷갈리는 문자(0/O, 1/l/I) 제외 12자.
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789'
    let p = ''
    for (let i = 0; i < 12; i++) p += chars[Math.floor(Math.random() * chars.length)]
    return p
  }

  const handleAddMember = async () => {
    if (addSaving) return
    const phoneDigits = addForm.phone.replace(/\D/g, '')
    const normalizedPhone = phoneDigits.length === 11
      ? `${phoneDigits.slice(0, 3)}-${phoneDigits.slice(3, 7)}-${phoneDigits.slice(7)}`
      : phoneDigits.length === 10
        ? `${phoneDigits.slice(0, 3)}-${phoneDigits.slice(3, 6)}-${phoneDigits.slice(6)}`
        : addForm.phone.trim()
    try {
      setAddSaving(true)
      const { data, error } = await supabase.functions.invoke('admin-create-member', {
        body: {
          name: addForm.name.trim(),
          email: addForm.email.trim().toLowerCase(),
          phone: normalizedPhone || undefined,
          password: addForm.password,
        },
      })
      if (error) {
        let bodyMsg = ''
        const ctx = (error as { context?: unknown }).context
        if (ctx instanceof Response) {
          try {
            const parsed = await ctx.clone().json() as { error?: string }
            bodyMsg = parsed?.error || ''
          } catch { /* not JSON */ }
        }
        throw new Error(bodyMsg || error.message)
      }
      const payload = (data ?? {}) as { error?: string; email?: string }
      if (payload.error) throw new Error(payload.error)
      toast.success(`${addForm.name} 회원이 추가되었습니다.`)
      setAddOpen(false)
      setAddForm({ name: '', email: '', phone: '', password: '' })
      await fetchData()
    } catch (err) {
      toast.error(`회원 추가 실패: ${err instanceof Error ? err.message : String(err)}`)
    } finally {
      setAddSaving(false)
    }
  }

  const handleDeleteMember = async () => {
    if (!deleteTarget || deleting) return
    try {
      setDeleting(true)
      const { data, error } = await supabase.functions.invoke('delete-member', {
        body: { user_id: deleteTarget.id },
      })
      if (error) {
        // Edge Function 의 응답 본문에서 사유 추출 — supabase-js 가 가려두는 부분.
        let bodyMsg = ''
        const ctx = (error as { context?: unknown }).context
        if (ctx instanceof Response) {
          try {
            const parsed = await ctx.clone().json() as { error?: string }
            bodyMsg = parsed?.error || ''
          } catch { /* not JSON */ }
        }
        throw new Error(bodyMsg || error.message)
      }
      if ((data as { error?: string })?.error) throw new Error((data as { error: string }).error)
      toast.success(`${deleteTarget.name || '회원'}이(가) 탈퇴 처리되었습니다.`)
      setDeleteTarget(null)
      // 회원 상세 모달이 열려있던 상태라면 닫기
      setViewing((cur) => (cur?.id === deleteTarget.id ? null : cur))
      await fetchData()
    } catch (err) {
      toast.error(`탈퇴 처리 실패: ${err instanceof Error ? err.message : String(err)}`)
    } finally {
      setDeleting(false)
    }
  }

  const handleRoleChange = async () => {
    if (!roleTarget) return
    try {
      // update 가 RLS 로 막혀 0행을 반환해도 error 가 없으므로, select 로 결과를 직접 확인.
      const { data, error } = await supabase
        .from('profiles')
        .update({ role: roleTarget.newRole } as never)
        .eq('id', roleTarget.id)
        .select('id, role')
      if (error) throw error
      if (!data || data.length === 0) {
        throw new Error('업데이트된 행이 없습니다. profiles RLS 정책이 admin update 를 허용하는지 확인해 주세요.')
      }
      toast.success(`${roleTarget.name || '회원'}의 권한이 ${roleTarget.newRole === 'admin' ? '관리자' : '일반회원'}으로 변경되었습니다.`)
      setRoleTarget(null)
      await fetchData()
    } catch (err) {
      toast.error(`권한 변경 실패: ${err instanceof Error ? err.message : String(err)}`)
    }
  }

  const resolveProvider = (m: MemberWithPurchases): string => {
    const p = (m as unknown as Record<string, unknown>).provider as string | undefined
    if (p) return p
    if (m.email?.endsWith('@kakao.com')) return 'kakao'
    return 'email'
  }

  const filtered = useMemo(() => members.filter((m) => {
    const matchesSearch = (m.name || '').includes(search)
      || (m.email || '').includes(search)
      || (m.phone || '').includes(search)
      || m.id.includes(search)
    if (!matchesSearch) return false
    if (memberTab === 'all') return true
    return resolveProvider(m) === memberTab
  }), [members, search, memberTab])

  const tabCounts = useMemo(() => {
    const c = { all: members.length, email: 0, kakao: 0, google: 0, guest: 0 }
    for (const m of members) {
      const p = resolveProvider(m)
      if (p in c) c[p as 'email' | 'kakao' | 'google' | 'guest']++
    }
    return c
  }, [members])

  // 검색어 또는 탭(가입방법) 필터가 적용된 상태인지
  const hasFilter = search.trim() !== '' || memberTab !== 'all'

  // 목록은 페이지 단위로만 표시 (엑셀 내보내기는 filtered 전체를 대상으로 함)
  const PER_PAGE = 20
  const totalPages = Math.max(1, Math.ceil(filtered.length / PER_PAGE))
  const pageClamped = Math.min(page, totalPages - 1)
  const paged = filtered.slice(pageClamped * PER_PAGE, (pageClamped + 1) * PER_PAGE)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { setPage(0) }, [search, memberTab])

  const exportToExcel = async (data: MemberWithPurchases[], filteredExport = false) => {
    // 약관·마케팅 수신 동의(카카오싱크, user_consents) — 표가 없거나 실패하면 빈칸
    type Consent = { user_id: string; terms_agreed_at: string | null; marketing_agreed: boolean; marketing_changed_at: string | null }
    const consentRes = await fetchAllRows((from, to) => supabase
      .from('user_consents' as never)
      .select('user_id, terms_agreed_at, marketing_agreed, marketing_changed_at')
      .order('user_id')
      .range(from, to))
    const consents = new Map<string, Consent>()
    if (!consentRes.error) for (const c of (consentRes.data ?? []) as unknown as Consent[]) consents.set(c.user_id, c)
    const header = ['이름', '가입방법', '이메일', '전화번호', '성별', '생년월일', '주소', '권한', '포인트', '구매 수', '총 결제액', 'utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term', '가입경로', '가입일', '마지막 접속', '약관 동의일', '마케팅 수신 동의', '마케팅 동의 변경일']
    const rows = data.map((m) => {
      const c = consents.get(m.id)
      const provider = (m as unknown as Record<string, unknown>).provider as string | undefined || (m.email?.endsWith('@kakao.com') ? 'kakao' : 'email')
      return [
        m.name || '',
        provider === 'kakao' ? '카카오' : provider === 'google' ? '구글' : provider === 'guest' ? '비회원' : '이메일',
        m.email || '',
        m.phone || '',
        m.gender === 'male' ? '남' : m.gender === 'female' ? '여' : '',
        m.birth_date || '',
        (m.address || '').replace(/\|/g, ' '),
        m.role === 'admin' ? '관리자' : '회원',
        m.points,
        m.purchaseCount,
        m.totalSpent,
        m.utm_source || '',
        m.utm_medium || '',
        m.utm_campaign || '',
        m.utm_content || '',
        m.utm_term || '',
        m.signup_referrer || '',
        new Date(m.created_at).toLocaleDateString('ko-KR'),
        m.last_active_at ? new Date(m.last_active_at).toLocaleDateString('ko-KR') : '',
        c?.terms_agreed_at ? new Date(c.terms_agreed_at).toLocaleDateString('ko-KR') : '',
        c ? (c.marketing_agreed ? '동의' : '미동의') : '',
        c?.marketing_changed_at ? new Date(c.marketing_changed_at).toLocaleDateString('ko-KR') : '',
      ]
    })

    // \uAD11\uACE0 \uCEA0\uD398\uC778 ID \uAC19\uC740 12\uC790\uB9AC \uC774\uC0C1 \uC22B\uC790\u00B7\uC55E\uC790\uB9AC 0 \uC22B\uC790\uB294 \uC5D1\uC140\uC774 \uC9C0\uC218\uD45C\uAE30(1.2E+17)\uB85C \uBC14\uAFD4 \uAC12\uC744 \uAE68\uB728\uB9AC\uBBC0\uB85C \uD14D\uC2A4\uD2B8 \uC218\uC2DD\uC73C\uB85C \uAC15\uC81C
    const csvCell = (cell: unknown) => {
      const s = String(cell).replace(/"/g, '""')
      return /^\d{12,}$/.test(s) || /^0\d+$/.test(s) ? `"=""${s}"""` : `"${s}"`
    }
    const BOM = '\uFEFF'
    const csv = BOM + [header, ...rows].map((row) => row.map(csvCell).join(',')).join('\n')

    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `회원목록${filteredExport ? '_검색결과' : ''}_${toLocalDateStr(new Date())}.csv`
    a.click()
    URL.revokeObjectURL(url)
  }

  const formatDate = (d: string) => new Date(d).toLocaleDateString('ko-KR')
  const formatGender = (g: string | null) => g === 'male' ? '남' : g === 'female' ? '여' : '-'
  // 이름이 6글자를 넘으면 …로 축약 (전체 이름은 title 툴팁으로 확인)
  const truncateName = (name: string | null) => {
    const n = name || '-'
    return n.length > 6 ? `${n.slice(0, 6)}…` : n
  }

  // 수강권 부여 모달: 검색어로 필터링한 강의/전자책 목록
  const grantItems = grantType === 'course' ? allCourses : grantType === 'ebook' ? allEbooks : []
  const grantFilteredItems = grantQuery.trim()
    ? grantItems.filter((i) => i.title.toLowerCase().includes(grantQuery.trim().toLowerCase()))
    : grantItems

  // 뉴스레터 부여: 검색어로 필터링한 강사/유료 글 목록
  const boardGrantQ = grantQuery.trim().toLowerCase()
  const boardFilteredInstructors = boardGrantQ
    ? allBoardInstructors.filter((i) => i.name.toLowerCase().includes(boardGrantQ))
    : allBoardInstructors
  const boardFilteredPosts = boardGrantQ
    ? allBoardPosts.filter((p) => p.title.toLowerCase().includes(boardGrantQ) || (p.instructor_name ?? '').toLowerCase().includes(boardGrantQ))
    : allBoardPosts

  // 수강권 부여 모달: 현재 선택 기준으로 만료일 미리보기 문구
  const grantExpiry = (grantOpen || bulkGrantOpen) && grantItemId && grantType !== 'board' ? computeGrantExpiry() : null
  const grantExpiryPreview = !grantItemId
    ? ''
    : grantExpiry
      ? `만료일: ${formatDate(grantExpiry)}`
      : grantMode === 'deadline'
        ? '무제한 (강의 다시보기 0일)'
        : grantMode === 'days'
          ? '무제한 (0일 또는 미입력)'
          : '날짜를 선택하세요'

  // 일괄 부여 모달: 검색어로 필터링한 회원 목록
  const bulkFilteredMembers = members.filter((m) => {
    const q = bulkMemberQuery.trim().toLowerCase()
    if (!q) return true
    return (m.name || '').toLowerCase().includes(q)
      || (m.email || '').toLowerCase().includes(q)
      || (m.phone || '').includes(bulkMemberQuery.trim())
  })

  // 강의/전자책(+뉴스레터) + 기간 선택 UI (1인·일괄 부여 모달 공통 — 뉴스레터는 1인 부여만)
  const renderGrantFields = (includeBoard = false) => (
    <>
      <div className="flex gap-2">
        <button type="button" onClick={() => { setGrantType('course'); setGrantItemId(''); setGrantQuery(''); setGrantMode('deadline') }}
          className={`flex-1 py-2 rounded-lg text-sm font-medium border cursor-pointer transition-colors ${grantType === 'course' ? 'bg-gray-900 text-white border-gray-900' : 'bg-white text-gray-500 border-gray-200'}`}>
          강의
        </button>
        <button type="button" onClick={() => { setGrantType('ebook'); setGrantItemId(''); setGrantQuery(''); setGrantMode('days') }}
          className={`flex-1 py-2 rounded-lg text-sm font-medium border cursor-pointer transition-colors ${grantType === 'ebook' ? 'bg-gray-900 text-white border-gray-900' : 'bg-white text-gray-500 border-gray-200'}`}>
          전자책
        </button>
        {includeBoard && (
          <button type="button" onClick={() => { setGrantType('board'); setGrantItemId(''); setGrantQuery(''); setBoardGrantKind('sub'); setGrantMonths('1') }}
            className={`flex-1 py-2 rounded-lg text-sm font-medium border cursor-pointer transition-colors ${grantType === 'board' ? 'bg-gray-900 text-white border-gray-900' : 'bg-white text-gray-500 border-gray-200'}`}>
            뉴스레터
          </button>
        )}
      </div>

      {grantType === 'board' ? (
        <>
          {/* 구독권(강사·개월) / 글 단건(영구) 선택 */}
          <div className="flex gap-1">
            <button type="button" onClick={() => { setBoardGrantKind('sub'); setGrantItemId(''); setGrantQuery('') }}
              className={`flex-1 py-1.5 rounded-lg text-xs font-medium border cursor-pointer transition-colors ${boardGrantKind === 'sub' ? 'bg-gray-900 text-white border-gray-900' : 'bg-white text-gray-500 border-gray-200'}`}>
              강사 구독권 (개월)
            </button>
            <button type="button" onClick={() => { setBoardGrantKind('post'); setGrantItemId(''); setGrantQuery('') }}
              className={`flex-1 py-1.5 rounded-lg text-xs font-medium border cursor-pointer transition-colors ${boardGrantKind === 'post' ? 'bg-gray-900 text-white border-gray-900' : 'bg-white text-gray-500 border-gray-200'}`}>
              글 단건 (영구)
            </button>
          </div>

          <Combobox
            value={grantItemId}
            onChange={(val: string | null) => {
              const next = val ?? ''
              setGrantItemId(next)
              if (boardGrantKind === 'sub') {
                const ins = allBoardInstructors.find((i) => String(i.id) === next)
                if (ins) setGrantMonths(String(ins.newsletter_months > 0 ? ins.newsletter_months : 1))
              }
            }}
            onClose={() => setGrantQuery('')}
          >
            <div className="relative">
              <ComboboxInput
                className="w-full border border-gray-200 rounded-lg pl-3 pr-9 py-2.5 text-sm outline-none focus:border-[#2ED573] bg-white"
                placeholder={boardGrantKind === 'sub' ? '강사 검색 또는 선택' : '유료 글 검색 또는 선택'}
                autoComplete="off"
                displayValue={(id: string) => boardGrantKind === 'sub'
                  ? allBoardInstructors.find((i) => String(i.id) === id)?.name ?? ''
                  : allBoardPosts.find((p) => String(p.id) === id)?.title ?? ''}
                onChange={(e) => setGrantQuery(e.target.value)}
              />
              <ComboboxButton className="absolute inset-y-0 right-0 flex items-center pr-2.5 bg-transparent border-none cursor-pointer">
                <i className="ti ti-chevron-down text-gray-400 text-sm" />
              </ComboboxButton>
              <ComboboxOptions
                anchor="bottom start"
                className="z-[70] w-[var(--input-width)] max-h-60 overflow-auto rounded-lg border border-gray-200 bg-white py-1 shadow-lg [--anchor-gap:4px]"
              >
                {boardGrantKind === 'sub' ? (
                  boardFilteredInstructors.length === 0 ? (
                    <div className="px-3 py-2 text-sm text-gray-400">검색 결과가 없습니다.</div>
                  ) : boardFilteredInstructors.map((ins) => (
                    <ComboboxOption
                      key={ins.id}
                      value={String(ins.id)}
                      className="cursor-pointer px-3 py-2 text-sm text-gray-700 data-[focus]:bg-[#2ED573]/10 data-[selected]:font-bold data-[selected]:text-[#2ED573]"
                    >
                      {ins.name}
                      {ins.newsletter_price ? <span className="text-xs text-gray-400 ml-1.5">{ins.newsletter_price.toLocaleString()}원/{ins.newsletter_months > 0 ? ins.newsletter_months : 1}개월</span> : <span className="text-xs text-gray-300 ml-1.5">구독 상품 없음</span>}
                    </ComboboxOption>
                  ))
                ) : (
                  boardFilteredPosts.length === 0 ? (
                    <div className="px-3 py-2 text-sm text-gray-400">유료 글이 없습니다.</div>
                  ) : boardFilteredPosts.map((post) => (
                    <ComboboxOption
                      key={post.id}
                      value={String(post.id)}
                      className="cursor-pointer px-3 py-2 text-sm text-gray-700 data-[focus]:bg-[#2ED573]/10 data-[selected]:font-bold data-[selected]:text-[#2ED573]"
                    >
                      {post.title}
                      {post.instructor_name && <span className="text-xs text-gray-400 ml-1.5">{post.instructor_name}</span>}
                    </ComboboxOption>
                  ))
                )}
              </ComboboxOptions>
            </div>
          </Combobox>

          {boardGrantKind === 'sub' ? (
            <div>
              <label className="text-xs font-bold text-gray-600 block mb-1.5">구독 기간 (개월)</label>
              <div className="relative">
                <input
                  type="number"
                  min={1}
                  step={1}
                  value={grantMonths}
                  onChange={(e) => setGrantMonths(e.target.value)}
                  className="w-full border border-gray-200 rounded-lg pl-3 pr-10 py-2 text-sm outline-none focus:border-[#2ED573]"
                />
                <span className="absolute right-3 top-1/2 -translate-y-1/2 text-xs text-gray-400">개월</span>
              </div>
              <p className="text-[11px] text-gray-400 mt-1.5">
                {(() => {
                  const m = Math.max(1, Number(grantMonths) || 1)
                  return `지금 기준 ~${formatDate(addMonthsKst(new Date(), m).toISOString())} (유효 구독이 남아 있으면 그 만료일부터 연장)`
                })()}
                <br />결제 없는 수기 부여라 자동갱신은 되지 않습니다.
              </p>
            </div>
          ) : (
            <p className="text-[11px] text-gray-400">글 단건 열람권은 기간 제한 없이 영구 열람입니다.</p>
          )}
        </>
      ) : (
      <>
      <Combobox
        value={grantItemId}
        onChange={(val: string | null) => {
          const next = val ?? ''
          setGrantItemId(next)
          const item = grantItems.find((i) => String(i.id) === next)
          if (item) setGrantDays(String(item.duration_days ?? 0))
        }}
        onClose={() => setGrantQuery('')}
      >
        <div className="relative">
          <ComboboxInput
            className="w-full border border-gray-200 rounded-lg pl-3 pr-9 py-2.5 text-sm outline-none focus:border-[#2ED573] bg-white"
            placeholder={grantType === 'course' ? '강의 검색 또는 선택' : '전자책 검색 또는 선택'}
            autoComplete="off"
            displayValue={(id: string) => grantItems.find((i) => String(i.id) === id)?.title ?? ''}
            onChange={(e) => setGrantQuery(e.target.value)}
          />
          <ComboboxButton className="absolute inset-y-0 right-0 flex items-center pr-2.5 bg-transparent border-none cursor-pointer">
            <i className="ti ti-chevron-down text-gray-400 text-sm" />
          </ComboboxButton>
          <ComboboxOptions
            anchor="bottom start"
            className="z-[70] w-[var(--input-width)] max-h-60 overflow-auto rounded-lg border border-gray-200 bg-white py-1 shadow-lg [--anchor-gap:4px]"
          >
            {grantFilteredItems.length === 0 ? (
              <div className="px-3 py-2 text-sm text-gray-400">검색 결과가 없습니다.</div>
            ) : grantFilteredItems.map((item) => (
              <ComboboxOption
                key={item.id}
                value={String(item.id)}
                className="cursor-pointer px-3 py-2 text-sm text-gray-700 data-[focus]:bg-[#2ED573]/10 data-[selected]:font-bold data-[selected]:text-[#2ED573]"
              >
                {item.title}
              </ComboboxOption>
            ))}
          </ComboboxOptions>
        </div>
      </Combobox>

      <div>
        <label className="text-xs font-bold text-gray-600 block mb-1.5">
          {grantType === 'course' ? '수강 기간' : '열람 기간'}
        </label>
        <div className="flex gap-1 mb-2">
          {grantType === 'course' && (
            <button type="button" onClick={() => setGrantMode('deadline')}
              className={`flex-1 py-1.5 rounded-lg text-xs font-medium border cursor-pointer transition-colors ${grantMode === 'deadline' ? 'bg-gray-900 text-white border-gray-900' : 'bg-white text-gray-500 border-gray-200'}`}>
              강의 마감일 기준
            </button>
          )}
          <button type="button" onClick={() => setGrantMode('days')}
            className={`flex-1 py-1.5 rounded-lg text-xs font-medium border cursor-pointer transition-colors ${grantMode === 'days' ? 'bg-gray-900 text-white border-gray-900' : 'bg-white text-gray-500 border-gray-200'}`}>
            일(day)
          </button>
          <button type="button" onClick={() => setGrantMode('date')}
            className={`flex-1 py-1.5 rounded-lg text-xs font-medium border cursor-pointer transition-colors ${grantMode === 'date' ? 'bg-gray-900 text-white border-gray-900' : 'bg-white text-gray-500 border-gray-200'}`}>
            날짜 지정
          </button>
        </div>

        {grantMode === 'deadline' && (
          <input
            type="text"
            disabled
            value=""
            placeholder="강의 마감일 + 수강 기간으로 자동 설정"
            className="w-full border border-gray-200 rounded-lg px-3 py-2 text-sm outline-none bg-gray-100 text-gray-400"
          />
        )}
        {grantMode === 'days' && (
          <input
            type="number"
            min={0}
            value={grantDays}
            onChange={(e) => setGrantDays(e.target.value)}
            placeholder="0 = 무제한"
            className="w-full border border-gray-200 rounded-lg px-3 py-2 text-sm outline-none focus:border-[#2ED573]"
          />
        )}
        {grantMode === 'date' && (
          <input
            type="date"
            value={grantDate}
            onChange={(e) => setGrantDate(e.target.value)}
            className="w-full border border-gray-200 rounded-lg px-3 py-2 text-sm outline-none focus:border-[#2ED573]"
          />
        )}

        {grantExpiryPreview && <p className="text-[11px] text-gray-400 mt-1.5">{grantExpiryPreview}</p>}
      </div>
      </>
      )}
    </>
  )

  return (
    <AdminLayout>
      <div className="flex items-center justify-between mb-6">
        <div>
          <h1 className="text-2xl font-bold text-gray-900">회원 관리</h1>
          <p className="text-sm text-gray-500 mt-1">전체 {members.length}명</p>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={() => { fetchData() ; toast.success('새로고침 완료') }}
            className="w-9 h-9 flex items-center justify-center bg-white border border-gray-200 text-gray-500 rounded-xl cursor-pointer hover:bg-gray-50 transition-colors"
            aria-label="새로고침"
          >
            <i className="ti ti-refresh text-sm" />
          </button>
          <button
            onClick={() => exportToExcel(filtered, hasFilter)}
            disabled={filtered.length === 0}
            title={hasFilter
              ? `검색·필터 결과 ${filtered.length}명을 내보냅니다`
              : `전체 회원 ${filtered.length}명을 내보냅니다`}
            className="bg-white border border-gray-200 text-gray-700 px-4 py-2 rounded-xl text-sm font-medium cursor-pointer hover:bg-gray-50 transition-colors flex items-center gap-1.5 disabled:opacity-40 disabled:cursor-not-allowed"
          >
            <i className="ti ti-file-spreadsheet text-sm" />
            엑셀 내보내기
            <span className="text-xs text-gray-400">
              {hasFilter ? `검색결과 ${filtered.length}` : `전체 ${filtered.length}`}
            </span>
          </button>
        </div>
      </div>

      <div className="mb-4 flex items-center justify-between gap-3 flex-wrap">
        <div className="relative max-w-xs flex-1 min-w-[200px]">
          <i className="ti ti-search absolute left-3 top-1/2 -translate-y-1/2 text-gray-400 text-sm" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="이름, 전화번호 검색..."
            className="w-full pl-9 pr-4 py-2 bg-white border border-gray-200 rounded-lg text-sm outline-none focus:border-[#2ED573]"
          />
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          <div className="flex items-center gap-1 bg-white border border-gray-200 rounded-lg p-1">
            {(['all', 'email', 'kakao', 'google', 'guest'] as const).map((t) => {
              const label = { all: '전체', email: '이메일', kakao: '카카오', google: '구글', guest: '비회원' }[t]
              const active = memberTab === t
              return (
                <button
                  key={t}
                  onClick={() => setMemberTab(t)}
                  className={`px-3 py-1.5 rounded-md text-xs font-semibold border-none cursor-pointer transition-colors ${
                    active ? 'bg-[#2ED573] text-white' : 'bg-transparent text-gray-600 hover:bg-gray-100'
                  }`}
                >
                  {label} <span className={`ml-1 text-[10px] ${active ? 'text-white/80' : 'text-gray-400'}`}>{tabCounts[t]}</span>
                </button>
              )
            })}
          </div>
          <button
            onClick={openBulkGrantModal}
            className="bg-gray-900 text-white px-4 py-2 rounded-xl text-sm font-bold cursor-pointer border-none hover:bg-gray-800 transition-colors flex items-center gap-1.5"
          >
            <i className="ti ti-ticket text-sm" /> 수강권 부여
          </button>
          <button
            onClick={() => {
              setAddForm({ name: '', email: '', phone: '', password: generatePassword() })
              setAddOpen(true)
            }}
            className="bg-[#2ED573] text-white px-4 py-2 rounded-xl text-sm font-bold cursor-pointer border-none hover:bg-[#25B866] transition-colors shadow-sm shadow-[#2ED573]/20 flex items-center gap-1.5"
          >
            <i className="ti ti-user-plus text-sm" /> 회원 추가
          </button>
        </div>
      </div>

      {loading ? (
        <div className="bg-white rounded-xl shadow-sm p-4 space-y-3">
          {[1, 2, 3, 4, 5].map((i) => <div key={i} className="animate-pulse h-12 bg-gray-100 rounded" />)}
        </div>
      ) : (
        <div className="bg-white rounded-xl shadow-sm overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-gray-50">
                <tr>
                  <th className="px-4 py-3 text-center font-bold text-gray-600 whitespace-nowrap">이름</th>
                  <th className="px-4 py-3 text-center font-bold text-gray-600 whitespace-nowrap">이메일</th>
                  <th className="px-4 py-3 text-center font-bold text-gray-600 whitespace-nowrap">전화번호</th>
                  <th className="px-4 py-3 text-center font-bold text-gray-600 whitespace-nowrap">성별</th>
                  <th className="px-4 py-3 text-center font-bold text-gray-600 whitespace-nowrap">생년월일</th>
                  <th className="px-4 py-3 text-center font-bold text-gray-600 whitespace-nowrap">주소</th>
                  <th className="px-4 py-3 text-center font-bold text-gray-600 whitespace-nowrap">권한</th>
                  <th className="px-4 py-3 text-center font-bold text-gray-600 whitespace-nowrap">포인트</th>
                  <th className="px-4 py-3 text-center font-bold text-gray-600 whitespace-nowrap">구매</th>
                  <th className="px-4 py-3 text-center font-bold text-gray-600 whitespace-nowrap">총 결제</th>
                  <th className="px-4 py-3 text-center font-bold text-gray-600 whitespace-nowrap">UTM</th>
                  <th className="px-4 py-3 text-center font-bold text-gray-600 whitespace-nowrap">가입일</th>
                  <th className="px-4 py-3 text-center font-bold text-gray-600 whitespace-nowrap">마지막 접속</th>
                  <th className="px-4 py-3 text-center font-bold text-gray-600 whitespace-nowrap">관리</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {filtered.length === 0 ? (
                  <tr><td colSpan={14} className="px-4 py-12 text-center text-gray-400">{search ? '검색 결과가 없습니다.' : '등록된 회원이 없습니다.'}</td></tr>
                ) : paged.map((m) => (
                  <tr key={m.id} className="hover:bg-gray-50 cursor-pointer" onClick={() => handleViewMember(m)}>
                    <td className="px-4 py-3 text-center font-medium whitespace-nowrap">
                      <span title={m.name || ''}>{truncateName(m.name)}</span>
                      {(() => {
                        const p = (m as unknown as Record<string, unknown>).provider as string | undefined
                        const provider = p || (m.email?.endsWith('@kakao.com') ? 'kakao' : 'email')
                        if (provider === 'kakao') return <span className="ml-1.5 text-[10px] bg-yellow-100 text-yellow-700 px-1.5 py-0.5 rounded">카카오</span>
                        if (provider === 'google') return <span className="ml-1.5 text-[10px] bg-blue-100 text-blue-700 px-1.5 py-0.5 rounded">구글</span>
                        if (provider === 'guest') return <span className="ml-1.5 text-[10px] bg-gray-200 text-gray-700 px-1.5 py-0.5 rounded">비회원</span>
                        return <span className="ml-1.5 text-[10px] bg-gray-100 text-gray-500 px-1.5 py-0.5 rounded">이메일</span>
                      })()}
                    </td>
                    <td className="px-4 py-3 text-center text-gray-500 text-xs">{m.email || '-'}</td>
                    <td className="px-4 py-3 text-center text-gray-500 whitespace-nowrap">{m.phone || '-'}</td>
                    <td className="px-4 py-3 text-center text-gray-500">{formatGender(m.gender)}</td>
                    <td className="px-4 py-3 text-center text-gray-500 text-xs whitespace-nowrap">{m.birth_date ? formatDate(m.birth_date) : '-'}</td>
                    <td className="px-4 py-3 text-center text-gray-500 text-xs max-w-[150px] truncate">{m.address ? m.address.split('|').slice(1).join(' ') : '-'}</td>
                    <td className="px-4 py-3 text-center">
                      <span className={`text-xs px-2 py-0.5 rounded-full ${
                        m.role === 'admin' ? 'bg-purple-100 text-purple-700' : 'bg-gray-100 text-gray-600'
                      }`}>
                        {m.role === 'admin' ? '관리자' : '회원'}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-center">
                      <span className={`text-sm font-medium ${m.points > 0 ? 'text-[#2ED573]' : 'text-gray-400'}`}>
                        {m.points > 0 ? `${m.points.toLocaleString()}P` : '0P'}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-center text-gray-500">{m.purchaseCount}</td>
                    <td className="px-4 py-3 text-center text-gray-700">{m.totalSpent > 0 ? `${m.totalSpent.toLocaleString()}원` : '-'}</td>
                    <td className="px-4 py-3 text-center text-gray-500 text-xs">
                      {m.utm_campaign || m.utm_source ? (
                        <span className="bg-blue-50 text-blue-600 px-1.5 py-0.5 rounded" title={[m.utm_source, m.utm_medium, m.utm_campaign].filter(Boolean).join(' / ')}>
                          {m.utm_campaign || m.utm_source}
                        </span>
                      ) : '-'}
                    </td>
                    <td className="px-4 py-3 text-center text-gray-400 text-xs whitespace-nowrap">{formatDate(m.created_at)}</td>
                    <td className="px-4 py-3 text-center text-gray-400 text-xs whitespace-nowrap">{m.last_active_at ? formatDate(m.last_active_at) : '-'}</td>
                    <td className="px-4 py-3 text-center">
                      <div className="flex items-center justify-center gap-1" onClick={(e) => e.stopPropagation()}>
                        <button
                          onClick={() => {
                            setRoleTarget({
                              id: m.id,
                              name: m.name || '회원',
                              newRole: m.role === 'admin' ? 'user' : 'admin',
                            })
                          }}
                          className={`w-8 h-8 flex items-center justify-center rounded-lg bg-transparent border-none cursor-pointer transition-colors ${
                            m.role === 'admin'
                              ? 'text-purple-500 hover:text-purple-600 hover:bg-purple-50'
                              : 'text-gray-400 hover:text-purple-500 hover:bg-purple-50'
                          }`}
                          aria-label={m.role === 'admin' ? '관리자 권한 회수' : '관리자 권한 부여'}
                          title={m.role === 'admin' ? '관리자 (클릭 시 권한 회수)' : '관리자 권한 부여'}
                        >
                          {m.role === 'admin' ? (
                            <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="currentColor" fillRule="evenodd" className="w-4 h-4">
                              <path d="M11.46 1.137a2 2 0 0 1 1.08 0l8 2.317a2 2 0 0 1 1.46 1.926v6.323a9 9 0 0 1-4.99 8.057l-3.575 1.79a2 2 0 0 1-1.79 0l-3.578-1.79a9 9 0 0 1-4.987-8.057V5.38a2 2 0 0 1 1.46-1.926zm4.247 7.156a1 1 0 0 0-1.414 0l-3.293 3.293-1.293-1.293-.094-.083a1 1 0 0 0-1.32 1.497l2 2 .094.083a1 1 0 0 0 1.32-.083l4-4 .083-.094a1 1 0 0 0-.083-1.32z" />
                            </svg>
                          ) : (
                            <i className="ti ti-shield text-sm" />
                          )}
                        </button>
                        <button
                          onClick={() => setDeleteTarget({ id: m.id, name: m.name || '회원', email: m.email || '' })}
                          disabled={m.id === user?.id}
                          className="w-8 h-8 flex items-center justify-center rounded-lg text-gray-400 hover:text-red-500 hover:bg-red-50 bg-transparent border-none cursor-pointer transition-colors disabled:opacity-30 disabled:cursor-not-allowed"
                          aria-label="회원 탈퇴"
                          title={m.id === user?.id ? '본인 계정은 여기서 탈퇴할 수 없습니다.' : '회원 탈퇴'}
                        >
                          <i className="ti ti-user-x text-sm" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {totalPages > 1 && (
            <div className="flex items-center justify-center gap-1 px-4 py-4 border-t border-gray-100">
              <button
                onClick={() => setPage(Math.max(0, pageClamped - 1))}
                disabled={pageClamped === 0}
                className="px-3 py-1.5 rounded-lg text-sm text-gray-500 bg-white border border-gray-200 cursor-pointer hover:bg-gray-50 disabled:opacity-40 disabled:cursor-not-allowed"
              >
                이전
              </button>
              {Array.from({ length: totalPages }, (_, i) => i)
                .filter((i) => Math.abs(i - pageClamped) <= 2 || i === 0 || i === totalPages - 1)
                .map((i, idx, arr) => (
                  <span key={i} className="flex items-center">
                    {idx > 0 && arr[idx - 1] !== i - 1 && <span className="px-1 text-gray-300 text-sm">…</span>}
                    <button
                      onClick={() => setPage(i)}
                      className={`min-w-[32px] px-2 py-1.5 rounded-lg text-sm cursor-pointer border ${
                        i === pageClamped
                          ? 'bg-[#2ED573] text-white border-[#2ED573] font-bold'
                          : 'bg-white text-gray-600 border-gray-200 hover:bg-gray-50'
                      }`}
                    >
                      {i + 1}
                    </button>
                  </span>
                ))}
              <button
                onClick={() => setPage(Math.min(totalPages - 1, pageClamped + 1))}
                disabled={pageClamped >= totalPages - 1}
                className="px-3 py-1.5 rounded-lg text-sm text-gray-500 bg-white border border-gray-200 cursor-pointer hover:bg-gray-50 disabled:opacity-40 disabled:cursor-not-allowed"
              >
                다음
              </button>
            </div>
          )}
        </div>
      )}

      {/* 회원 상세 모달 */}
      <Dialog open={!!viewing} onClose={() => { setViewing(null); if (searchParams.get('user')) setSearchParams({}, { replace: true }) }} className="relative z-50">
        <div className="fixed inset-0 bg-black/40" aria-hidden="true" />
        <div className="fixed inset-0 flex items-center justify-center p-4">
          <DialogPanel className="bg-white rounded-2xl p-6 max-w-lg w-full shadow-xl max-h-[80vh] overflow-y-auto">
            {viewing && (
              <>
                <DialogTitle className="text-lg font-bold text-gray-900 mb-4">회원 정보</DialogTitle>

                <div className="grid grid-cols-2 gap-3 mb-6">
                  <InfoItem label="이름" value={viewing.name || '-'} />
                  <InfoItem label="이메일" value={viewing.email || '-'} />
                  <InfoItem label="전화번호" value={viewing.phone || '-'} />
                  <InfoItem label="성별" value={formatGender(viewing.gender)} />
                  <InfoItem label="생년월일" value={viewing.birth_date ? formatDate(viewing.birth_date) : '-'} />
                  <InfoItem label="주소" value={viewing.address || '-'} full />
                  <InfoItem label="포인트" value={`${viewing.points.toLocaleString()}P`} />
                  <InfoItem label="권한" value={viewing.role === 'admin' ? '관리자' : '일반회원'} />
                  <InfoItem label="가입일" value={formatDate(viewing.created_at)} />
                  <InfoItem label="마지막 접속" value={viewing.last_active_at ? formatDate(viewing.last_active_at) : '-'} />
                  <InfoItem label="총 구매" value={`${viewing.purchaseCount}건`} />
                  <InfoItem label="총 결제" value={`${viewing.totalSpent.toLocaleString()}원`} />
                </div>

                {/* UTM 유입 정보 & 가입 경로 */}
                {(viewing.utm_source || viewing.utm_medium || viewing.utm_campaign || viewing.utm_content || viewing.utm_term || viewing.signup_referrer) && (
                  <div className="mb-6">
                    <h3 className="text-sm font-bold text-gray-900 mb-2">유입 정보</h3>
                    <div className="bg-gray-50 rounded-xl p-3 grid grid-cols-2 sm:grid-cols-3 gap-2 text-xs">
                      {viewing.signup_referrer && <div><span className="text-gray-400 block">가입 경로</span><span className="text-gray-700 font-medium">{viewing.signup_referrer}</span></div>}
                      {viewing.utm_source && <div><span className="text-gray-400 block">source</span><span className="text-gray-700 font-medium">{viewing.utm_source}</span></div>}
                      {viewing.utm_medium && <div><span className="text-gray-400 block">medium</span><span className="text-gray-700 font-medium">{viewing.utm_medium}</span></div>}
                      {viewing.utm_campaign && <div><span className="text-gray-400 block">campaign</span><span className="text-gray-700 font-medium">{viewing.utm_campaign}</span></div>}
                      {viewing.utm_content && <div><span className="text-gray-400 block">content</span><span className="text-gray-700 font-medium">{viewing.utm_content}</span></div>}
                      {viewing.utm_term && <div><span className="text-gray-400 block">term</span><span className="text-gray-700 font-medium">{viewing.utm_term}</span></div>}
                    </div>
                  </div>
                )}

                {/* 포인트 관리 */}
                <div className="mb-6">
                  <h3 className="text-sm font-bold text-gray-900 mb-3">포인트 관리</h3>
                  <div className="bg-gray-50 rounded-xl p-4">
                    <div className="flex items-center justify-between mb-3">
                      <span className="text-sm text-gray-500">현재 잔액</span>
                      <span className="text-lg font-bold text-[#2ED573]">{viewing.points.toLocaleString()}P</span>
                    </div>
                    <div className="flex gap-2 mb-2">
                      <button
                        type="button"
                        onClick={() => setPointForm(prev => ({ ...prev, type: 'charge' }))}
                        className={`flex-1 py-1.5 rounded-lg text-sm font-medium cursor-pointer border-none transition-colors ${
                          pointForm.type === 'charge'
                            ? 'bg-[#2ED573] text-gray-900'
                            : 'bg-gray-200 text-gray-500 hover:bg-gray-300'
                        }`}
                      >
                        충전
                      </button>
                      <button
                        type="button"
                        onClick={() => setPointForm(prev => ({ ...prev, type: 'deduct' }))}
                        className={`flex-1 py-1.5 rounded-lg text-sm font-medium cursor-pointer border-none transition-colors ${
                          pointForm.type === 'deduct'
                            ? 'bg-red-500 text-white'
                            : 'bg-gray-200 text-gray-500 hover:bg-gray-300'
                        }`}
                      >
                        차감
                      </button>
                    </div>
                    <div className="flex gap-2">
                      <input
                        type="number"
                        value={pointForm.amount}
                        onChange={(e) => setPointForm(prev => ({ ...prev, amount: e.target.value }))}
                        placeholder="금액"
                        min="1"
                        className="w-28 px-3 py-2 border border-gray-200 rounded-lg text-sm outline-none focus:border-[#2ED573]"
                      />
                      <input
                        type="text"
                        value={pointForm.memo}
                        onChange={(e) => setPointForm(prev => ({ ...prev, memo: e.target.value }))}
                        placeholder="사유 (예: 무통장입금)"
                        className="flex-1 px-3 py-2 border border-gray-200 rounded-lg text-sm outline-none focus:border-[#2ED573]"
                      />
                      <button
                        onClick={handlePointSubmit}
                        disabled={pointSubmitting || !pointForm.amount}
                        className={`px-4 py-2 rounded-lg text-sm font-medium cursor-pointer border-none transition-colors disabled:opacity-40 disabled:cursor-not-allowed whitespace-nowrap ${
                          pointForm.type === 'charge'
                            ? 'bg-[#2ED573] text-gray-900 hover:bg-[#25B866]'
                            : 'bg-red-500 text-white hover:bg-red-600'
                        }`}
                      >
                        {pointSubmitting ? '처리중...' : '확인'}
                      </button>
                    </div>
                  </div>

                  {pointLogs.length > 0 && (() => {
                    const perPage = 5
                    const totalPages = Math.ceil(pointLogs.length / perPage)
                    const paged = pointLogs.slice(pointLogPage * perPage, (pointLogPage + 1) * perPage)
                    return (
                    <div className="mt-3 space-y-1.5">
                      <div className="flex items-center justify-between">
                        <p className="text-xs text-gray-400 font-medium">포인트 내역 ({pointLogs.length}건)</p>
                        {totalPages > 1 && (
                          <div className="flex items-center gap-1">
                            <button
                              onClick={() => setPointLogPage((p) => Math.max(0, p - 1))}
                              disabled={pointLogPage === 0}
                              className="w-6 h-6 flex items-center justify-center rounded text-gray-400 hover:text-gray-700 bg-transparent border-none cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed"
                            >
                              <i className="ti ti-chevron-left text-xs" />
                            </button>
                            <span className="text-[10px] text-gray-400">{pointLogPage + 1}/{totalPages}</span>
                            <button
                              onClick={() => setPointLogPage((p) => Math.min(totalPages - 1, p + 1))}
                              disabled={pointLogPage >= totalPages - 1}
                              className="w-6 h-6 flex items-center justify-center rounded text-gray-400 hover:text-gray-700 bg-transparent border-none cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed"
                            >
                              <i className="ti ti-chevron-right text-xs" />
                            </button>
                          </div>
                        )}
                      </div>
                      {paged.map((log) => (
                        <div key={log.id} className="flex items-center justify-between py-1.5 px-3 bg-gray-50 rounded-lg">
                          <div className="flex items-center gap-2 min-w-0">
                            <span className={`text-xs px-1.5 py-0.5 rounded font-medium shrink-0 ${
                              log.type === 'charge' ? 'bg-green-100 text-green-700'
                              : log.type === 'deduct' ? 'bg-red-100 text-red-700'
                              : log.type === 'use' ? 'bg-blue-100 text-blue-700'
                              : 'bg-yellow-100 text-yellow-700'
                            }`}>
                              {log.type === 'charge' ? '충전' : log.type === 'deduct' ? '차감' : log.type === 'use' ? '사용' : '환불'}
                            </span>
                            <span className="text-sm text-gray-600 truncate">{log.memo || '-'}</span>
                          </div>
                          <div className="flex items-center gap-2 shrink-0 ml-2">
                            <span className={`text-sm font-semibold ${log.amount > 0 ? 'text-green-600' : 'text-red-600'}`}>
                              {log.amount > 0 ? '+' : ''}{log.amount.toLocaleString()}P
                            </span>
                            <span className="text-xs text-gray-400">{formatDate(log.created_at)}</span>
                          </div>
                        </div>
                      ))}
                    </div>
                    )
                  })()}
                </div>

                <div>
                  <div className="flex items-center justify-between mb-2">
                    <h3 className="text-sm font-bold text-gray-900">구매 내역 ({purchases.length}건)</h3>
                    <div className="flex items-center gap-2">
                      {(() => {
                        const totalPages = Math.ceil(purchases.length / 5)
                        return totalPages > 1 ? (
                          <div className="flex items-center gap-1">
                            <button onClick={() => setPurchasePage((p) => Math.max(0, p - 1))} disabled={purchasePage === 0} className="w-6 h-6 flex items-center justify-center rounded text-gray-400 hover:text-gray-700 bg-transparent border-none cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed"><i className="ti ti-chevron-left text-xs" /></button>
                            <span className="text-[10px] text-gray-400">{purchasePage + 1}/{totalPages}</span>
                            <button onClick={() => setPurchasePage((p) => Math.min(totalPages - 1, p + 1))} disabled={purchasePage >= totalPages - 1} className="w-6 h-6 flex items-center justify-center rounded text-gray-400 hover:text-gray-700 bg-transparent border-none cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed"><i className="ti ti-chevron-right text-xs" /></button>
                          </div>
                        ) : null
                      })()}
                      <button
                        onClick={openGrantModal}
                        className="px-3 py-1.5 bg-[#2ED573] text-white text-xs font-bold rounded-lg border-none cursor-pointer hover:bg-[#25B866] transition-colors flex items-center gap-1"
                      >
                        <i className="ti ti-plus text-xs" /> 수강권 부여
                      </button>
                    </div>
                  </div>
                  {purchases.length > 0 ? (
                    <div className="space-y-2">
                      {purchases.slice(purchasePage * 5, (purchasePage + 1) * 5).map((p) => (
                        <div key={p.id} className="flex items-center justify-between py-2 px-3 bg-gray-50 rounded-lg">
                          <div className="flex-1 min-w-0">
                            <div className="flex items-center gap-1.5">
                              <span className="text-sm text-gray-700 truncate">{p.title}</span>
                              {p.payment_method === 'toss' && (
                                <span className="text-[9px] px-1 py-0.5 bg-blue-50 text-blue-600 rounded shrink-0">카드</span>
                              )}
                              {(p.payment_method === 'bank' || p.payment_method === 'cash') && (
                                <span className="text-[9px] px-1 py-0.5 bg-amber-50 text-amber-700 rounded shrink-0">{p.payment_method === 'cash' ? '현금' : '무통장'}</span>
                              )}
                              {p.payment_method === 'linkpay' && (
                                <span className="text-[9px] px-1 py-0.5 bg-emerald-50 text-emerald-600 rounded shrink-0">링크페이</span>
                              )}
                            </div>
                            <span className="text-[10px] text-gray-400">
                              {(() => {
                                const unit = (p.payment_method === 'toss' || p.payment_method === 'linkpay' || p.payment_method === 'bank' || p.payment_method === 'cash') ? '원' : 'P'
                                if (p.original_price && p.original_price !== p.price) {
                                  return <><span className="line-through">{p.original_price.toLocaleString()}{unit}</span> → <span className="text-[#2ED573] font-bold">{p.price > 0 ? `${p.price.toLocaleString()}${unit}` : '무료'}</span> (쿠폰)</>
                                }
                                return p.price > 0 ? `${p.price.toLocaleString()}${unit}` : '무료'
                              })()}
                              {' · '}{formatDate(p.purchased_at)}
                              {p.expires_at && ` · ~${formatDate(p.expires_at)}`}
                            </span>
                            {p.ebook_id && (() => {
                              const r = ebookReading.get(p.ebook_id)
                              return (
                                <span className="block text-[10px] mt-0.5" title={READING_LOG_NOTE}>
                                  {r ? (
                                    <span className="text-gray-600">
                                      <i className="ti ti-book text-[10px] mr-0.5" />
                                      진도율 <b className="text-[#2ED573]">{progressPercent(r)}%</b> ({r.max_page}/{r.total_pages}쪽) · 마지막으로 읽은 날 {formatDate(r.last_read_at)} · {r.open_count}번 열람
                                    </span>
                                  ) : (
                                    <span className="text-gray-300">읽은 기록 없음 (기능 배포 이후 기록만 있음)</span>
                                  )}
                                </span>
                              )
                            })()}
                          </div>
                          <div className="flex items-center gap-1 shrink-0 ml-3">
                            {(p.course_id || p.ebook_id) && (
                              <button
                                onClick={() => { setPriceTarget({ id: p.id, title: p.title, price: p.price }); setPriceValue(String(p.price)); setPriceReason('') }}
                                className="px-2 py-1 text-[10px] font-medium text-gray-600 bg-gray-100 rounded border-none cursor-pointer hover:bg-gray-200 transition-colors whitespace-nowrap"
                              >
                                금액 수정
                              </button>
                            )}
                            {(p.course_id || p.ebook_id) && (
                              <button
                                onClick={() => openExpiryEdit({ id: p.id, title: p.title, expires_at: p.expires_at })}
                                className="px-2 py-1 text-[10px] font-medium text-blue-600 bg-blue-50 rounded border-none cursor-pointer hover:bg-blue-100 transition-colors whitespace-nowrap"
                              >
                                기간 수정
                              </button>
                            )}
                            {(p.course_id || p.ebook_id || p.board_instructor_id) && (
                              <button
                                onClick={() => openTransfer({ id: p.id, title: p.title, price: p.price })}
                                className="px-2 py-1 text-[10px] font-medium text-purple-600 bg-purple-50 rounded border-none cursor-pointer hover:bg-purple-100 transition-colors whitespace-nowrap"
                              >
                                이전
                              </button>
                            )}
                            {p.payment_method === 'toss' && p.payment_key && !p.board_instructor_id && p.price > 0 && (
                              <button
                                onClick={() => openPartial({ id: p.id, title: p.title, price: p.price })}
                                className="px-2 py-1 text-[10px] font-medium text-orange-600 bg-orange-50 rounded border-none cursor-pointer hover:bg-orange-100 transition-colors whitespace-nowrap"
                              >
                                부분 환불
                              </button>
                            )}
                            <button
                              onClick={() => setRefundTarget({ id: p.id, title: p.title, price: p.price, coupon_id: p.coupon_id, payment_method: p.payment_method, payment_key: p.payment_key, course_id: p.course_id, ebook_id: p.ebook_id })}
                              className="px-2 py-1 text-[10px] font-medium text-yellow-600 bg-yellow-50 rounded border-none cursor-pointer hover:bg-yellow-100 transition-colors whitespace-nowrap"
                            >
                              환불
                            </button>
                            <button
                              onClick={() => setDeleteTargetPurchase(p.id)}
                              className="w-6 h-6 flex items-center justify-center rounded text-gray-300 hover:text-red-500 hover:bg-red-50 bg-transparent border-none cursor-pointer transition-colors"
                              aria-label="삭제"
                            >
                              <i className="ti ti-x text-xs" />
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="text-xs text-gray-400 text-center py-4">구매 내역이 없습니다.</p>
                  )}
                </div>

                {/* 뉴스레터 정기구독(빌링) — 자동갱신 해지는 환불과 별개 (열람권은 만료일까지 유지) */}
                {memberSubs.length > 0 && (
                  <div className="mt-6">
                    <h3 className="text-sm font-bold text-gray-900 mb-2">뉴스레터 정기구독 ({memberSubs.length}건)</h3>
                    <div className="space-y-2">
                      {memberSubs.map((sub) => {
                        const months = sub.period_months > 0 ? sub.period_months : 1
                        return (
                          <div key={sub.id} className="flex items-center justify-between py-2 px-3 bg-gray-50 rounded-lg">
                            <div className="flex-1 min-w-0">
                              <div className="flex items-center gap-1.5">
                                <span className="text-sm text-gray-700 truncate">{sub.instructor?.name ?? '강사'} 뉴스레터</span>
                                {sub.status === 'active' ? (
                                  <span className="text-[9px] px-1 py-0.5 bg-green-50 text-green-600 rounded shrink-0">자동갱신 중</span>
                                ) : sub.status === 'failed' ? (
                                  <span className="text-[9px] px-1 py-0.5 bg-red-50 text-red-500 rounded shrink-0">결제 실패</span>
                                ) : (
                                  <span className="text-[9px] px-1 py-0.5 bg-gray-100 text-gray-500 rounded shrink-0">해지됨</span>
                                )}
                              </div>
                              <span className="text-[10px] text-gray-400">
                                {months === 1 ? '매월' : `${months}개월마다`} {sub.price.toLocaleString()}원
                                {sub.card_company && sub.card_number && ` · ${sub.card_company} ${sub.card_number}`}
                                {sub.status === 'active' && sub.next_charge_at && ` · 다음 결제 ${formatDate(sub.next_charge_at)}`}
                                {sub.status !== 'active' && sub.current_expires_at && ` · ~${formatDate(sub.current_expires_at)}`}
                              </span>
                            </div>
                            {(sub.status === 'active' || sub.status === 'failed') && (
                              <div className="flex items-center gap-1 shrink-0 ml-3">
                                {subCancelTarget === sub.id ? (
                                  <>
                                    <span className="text-[10px] text-gray-500">해지할까요?</span>
                                    <button
                                      onClick={() => handleCancelMemberSub(sub)}
                                      disabled={subCanceling}
                                      className="px-2 py-1 text-[10px] font-medium text-white bg-red-500 rounded border-none cursor-pointer hover:bg-red-600 transition-colors whitespace-nowrap disabled:opacity-50"
                                    >
                                      {subCanceling ? '처리 중...' : '해지'}
                                    </button>
                                    <button
                                      onClick={() => setSubCancelTarget(null)}
                                      disabled={subCanceling}
                                      className="px-2 py-1 text-[10px] font-medium text-gray-500 bg-gray-100 rounded border-none cursor-pointer hover:bg-gray-200 transition-colors whitespace-nowrap"
                                    >
                                      취소
                                    </button>
                                  </>
                                ) : (
                                  <button
                                    onClick={() => setSubCancelTarget(sub.id)}
                                    className="px-2 py-1 text-[10px] font-medium text-red-500 bg-red-50 rounded border-none cursor-pointer hover:bg-red-100 transition-colors whitespace-nowrap"
                                  >
                                    자동갱신 해지
                                  </button>
                                )}
                              </div>
                            )}
                          </div>
                        )
                      })}
                    </div>
                    <p className="text-[10px] text-gray-400 mt-1.5">
                      해지는 다음 자동결제만 중단합니다. 이미 결제된 열람권 회수·환불은 위 구매 내역의 환불 버튼을 이용하세요.
                    </p>
                  </div>
                )}

                {/* 쿠폰 발급 내역 */}
                {memberCoupons.length > 0 && (() => {
                  const perPage = 5
                  const totalPages = Math.ceil(memberCoupons.length / perPage)
                  const paged = memberCoupons.slice(couponPage * perPage, (couponPage + 1) * perPage)
                  return (
                  <div className="mt-6">
                    <div className="flex items-center justify-between mb-2">
                      <h3 className="text-sm font-bold text-gray-900">쿠폰 ({memberCoupons.length}건)</h3>
                      {totalPages > 1 && (
                        <div className="flex items-center gap-1">
                          <button onClick={() => setCouponPage((p) => Math.max(0, p - 1))} disabled={couponPage === 0} className="w-6 h-6 flex items-center justify-center rounded text-gray-400 hover:text-gray-700 bg-transparent border-none cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed"><i className="ti ti-chevron-left text-xs" /></button>
                          <span className="text-[10px] text-gray-400">{couponPage + 1}/{totalPages}</span>
                          <button onClick={() => setCouponPage((p) => Math.min(totalPages - 1, p + 1))} disabled={couponPage >= totalPages - 1} className="w-6 h-6 flex items-center justify-center rounded text-gray-400 hover:text-gray-700 bg-transparent border-none cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed"><i className="ti ti-chevron-right text-xs" /></button>
                        </div>
                      )}
                    </div>
                    <div className="space-y-2">
                      {paged.map((c) => (
                        <div key={c.claim_id} className="flex items-center justify-between py-2 px-3 bg-gray-50 rounded-lg">
                          <div className="flex items-center gap-2 min-w-0 flex-1">
                            <span className={`text-[10px] px-1.5 py-0.5 rounded font-medium shrink-0 ${
                              c.used_at ? 'bg-gray-200 text-gray-500' : 'bg-green-100 text-green-700'
                            }`}>
                              {c.used_at ? '사용됨' : '미사용'}
                            </span>
                            <span className="text-sm text-gray-700 truncate">
                              {c.coupon.title?.split('\n')[0]}
                            </span>
                            <span className="text-xs text-gray-400 shrink-0">
                              {c.coupon.discount_type === 'percent' ? `${c.coupon.discount_value}%` : `${c.coupon.discount_value.toLocaleString()}원`}
                            </span>
                          </div>
                          <div className="flex items-center gap-2 shrink-0 ml-3">
                            <span className="text-xs text-gray-400">{formatDate(c.claimed_at)}</span>
                            <button
                              onClick={() => handleDeleteCouponClaim(c.claim_id)}
                              className="w-6 h-6 flex items-center justify-center rounded text-gray-300 hover:text-red-500 hover:bg-red-50 bg-transparent border-none cursor-pointer transition-colors"
                              aria-label="회수"
                            >
                              <i className="ti ti-x text-xs" />
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                  )
                })()}

                {/* 최근 수강 내역 */}
                {(() => {
                  const perPage = 5
                  const totalPages = Math.max(1, Math.ceil(progressRecords.length / perPage))
                  const paged = progressRecords.slice(progressPage * perPage, (progressPage + 1) * perPage)
                  return (
                    <div className="mt-6">
                      <div className="flex items-center justify-between mb-2">
                        <h3 className="text-sm font-bold text-gray-900">최근 수강 내역 ({progressRecords.length}건)</h3>
                        {totalPages > 1 && (
                          <div className="flex items-center gap-1">
                            <button onClick={() => setProgressPage((p) => Math.max(0, p - 1))} disabled={progressPage === 0} className="w-6 h-6 flex items-center justify-center rounded text-gray-400 hover:text-gray-700 bg-transparent border-none cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed"><i className="ti ti-chevron-left text-xs" /></button>
                            <span className="text-[10px] text-gray-400">{progressPage + 1}/{totalPages}</span>
                            <button onClick={() => setProgressPage((p) => Math.min(totalPages - 1, p + 1))} disabled={progressPage >= totalPages - 1} className="w-6 h-6 flex items-center justify-center rounded text-gray-400 hover:text-gray-700 bg-transparent border-none cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed"><i className="ti ti-chevron-right text-xs" /></button>
                          </div>
                        )}
                      </div>
                      {progressRecords.length > 0 ? (
                        <div className="space-y-2">
                          {paged.map((r) => (
                            <div key={r.id} className="flex items-center justify-between py-2 px-3 bg-gray-50 rounded-lg">
                              <div className="flex items-center gap-2 min-w-0 flex-1">
                                <span className={`text-[10px] px-1.5 py-0.5 rounded font-medium shrink-0 ${r.is_completed ? 'bg-green-100 text-green-700' : 'bg-gray-200 text-gray-500'}`}>
                                  {r.is_completed ? '완료' : '진행중'}
                                </span>
                                <div className="min-w-0 flex-1">
                                  <p className="text-sm text-gray-700 truncate">{r.course?.title || '-'}</p>
                                  <p className="text-[10px] text-gray-400 truncate">
                                    {r.curriculum_item?.week ? `[${r.curriculum_item.week}주차] ` : ''}{r.curriculum_item?.label || '-'}
                                  </p>
                                </div>
                              </div>
                              <span className="text-xs text-gray-400 shrink-0 ml-3">{formatDate(r.last_watched_at)}</span>
                            </div>
                          ))}
                        </div>
                      ) : (
                        <p className="text-xs text-gray-400 text-center py-4">수강 내역이 없습니다.</p>
                      )}
                    </div>
                  )
                })()}

                {/* 작성한 후기 내역 */}
                {(() => {
                  const perPage = 3
                  const totalPages = Math.max(1, Math.ceil(memberReviews.length / perPage))
                  const paged = memberReviews.slice(reviewsPage * perPage, (reviewsPage + 1) * perPage)
                  return (
                    <div className="mt-6">
                      <div className="flex items-center justify-between mb-2">
                        <h3 className="text-sm font-bold text-gray-900">작성한 후기 ({memberReviews.length}건)</h3>
                        {totalPages > 1 && (
                          <div className="flex items-center gap-1">
                            <button onClick={() => setReviewsPage((p) => Math.max(0, p - 1))} disabled={reviewsPage === 0} className="w-6 h-6 flex items-center justify-center rounded text-gray-400 hover:text-gray-700 bg-transparent border-none cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed"><i className="ti ti-chevron-left text-xs" /></button>
                            <span className="text-[10px] text-gray-400">{reviewsPage + 1}/{totalPages}</span>
                            <button onClick={() => setReviewsPage((p) => Math.min(totalPages - 1, p + 1))} disabled={reviewsPage >= totalPages - 1} className="w-6 h-6 flex items-center justify-center rounded text-gray-400 hover:text-gray-700 bg-transparent border-none cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed"><i className="ti ti-chevron-right text-xs" /></button>
                          </div>
                        )}
                      </div>
                      {memberReviews.length > 0 ? (
                        <div className="space-y-2">
                          {paged.map((rv) => (
                            <div key={rv.id} className="py-2 px-3 bg-gray-50 rounded-lg">
                              <div className="flex items-center justify-between gap-2 mb-1">
                                <div className="flex items-center gap-2 min-w-0 flex-1">
                                  <span className="text-yellow-400 text-xs shrink-0">{'★'.repeat(rv.rating)}{'☆'.repeat(5 - rv.rating)}</span>
                                  <span className="text-xs text-gray-500 truncate">{rv.course?.title || '-'}</span>
                                </div>
                                <span className="text-[10px] text-gray-400 shrink-0">{formatDate(rv.created_at)}</span>
                              </div>
                              <p className="text-sm font-medium text-gray-800 truncate">{rv.title}</p>
                              <p className="text-xs text-gray-500 line-clamp-2 mt-0.5">{rv.content}</p>
                            </div>
                          ))}
                        </div>
                      ) : (
                        <p className="text-xs text-gray-400 text-center py-4">작성한 후기가 없습니다.</p>
                      )}
                    </div>
                  )
                })()}

                <button
                  onClick={() => { setViewing(null); if (searchParams.get('user')) setSearchParams({}, { replace: true }) }}
                  className="mt-6 w-full py-2 bg-gray-100 text-gray-600 rounded-lg cursor-pointer border-none text-sm hover:bg-gray-200"
                >
                  닫기
                </button>
              </>
            )}
          </DialogPanel>
        </div>
      </Dialog>

      {/* 수강권 수기 부여 */}
      <Dialog open={grantOpen} onClose={() => setGrantOpen(false)} className="relative z-[60]">
        <div className="fixed inset-0 bg-black/30" />
        <div className="fixed inset-0 flex items-center justify-center p-4">
          <DialogPanel className="bg-white rounded-xl p-6 max-w-sm w-full shadow-xl">
            <DialogTitle className="text-base font-bold text-gray-900 mb-4">수강권 수기 부여</DialogTitle>
            <p className="text-xs text-gray-400 mb-2">{viewing?.name || '회원'}에게 강의/전자책/뉴스레터 수강권을 부여합니다.</p>
            <p className="text-[11px] text-amber-700 bg-amber-50 rounded-lg px-3 py-2 mb-4 leading-relaxed">링크페이로 결제한 회원이면 여기서 주지 말고 <b>링크페이 연동 → 수동 부여</b>를 쓰세요. 여기서 주면 0원 수강권이라 결제 금액이 매출에 잡히지 않습니다.</p>

            <div className="space-y-3">
              {renderGrantFields(true)}

              <div className="flex gap-2 pt-2">
                <button onClick={() => setGrantOpen(false)}
                  className="flex-1 py-2.5 text-sm font-medium text-gray-600 bg-gray-100 rounded-lg border-none cursor-pointer hover:bg-gray-200">
                  취소
                </button>
                <button onClick={handleGrant} disabled={grantSaving || !grantItemId}
                  className="flex-1 py-2.5 text-sm font-medium text-white bg-[#2ED573] rounded-lg border-none cursor-pointer hover:bg-[#25B866] disabled:opacity-50">
                  {grantSaving ? '처리 중...' : '부여하기'}
                </button>
              </div>
            </div>
          </DialogPanel>
        </div>
      </Dialog>

      {/* 수강권 일괄 부여 (여러 회원 선택) */}
      <Dialog open={bulkGrantOpen} onClose={() => setBulkGrantOpen(false)} className="relative z-[60]">
        <div className="fixed inset-0 bg-black/30" />
        <div className="fixed inset-0 flex items-center justify-center p-4">
          <DialogPanel className="bg-white rounded-xl p-6 max-w-md w-full shadow-xl max-h-[90vh] overflow-y-auto">
            <DialogTitle className="text-base font-bold text-gray-900 mb-1">수강권 일괄 부여</DialogTitle>
            <p className="text-xs text-gray-400 mb-4">선택한 회원들에게 강의/전자책 수강권을 한 번에 부여합니다.</p>

            <div className="space-y-3">
              {/* 회원 선택 */}
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="text-xs font-bold text-gray-600">회원 선택 ({bulkSelectedIds.size}명)</label>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setBulkSelectedIds((prev) => {
                        const next = new Set(prev)
                        bulkFilteredMembers.forEach((m) => next.add(m.id))
                        return next
                      })}
                      className="text-[11px] text-[#2ED573] font-medium bg-transparent border-none cursor-pointer hover:underline"
                    >
                      검색결과 전체선택
                    </button>
                    {bulkSelectedIds.size > 0 && (
                      <button
                        type="button"
                        onClick={() => setBulkSelectedIds(new Set())}
                        className="text-[11px] text-gray-400 font-medium bg-transparent border-none cursor-pointer hover:underline"
                      >
                        선택 해제
                      </button>
                    )}
                  </div>
                </div>
                <div className="mb-2 border border-dashed border-gray-300 rounded-lg px-3 py-2.5 bg-gray-50">
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-xs font-bold text-gray-700 m-0">엑셀로 한 번에 고르기</p>
                      <p className="text-[11px] text-gray-400 m-0 mt-0.5">연락처(또는 이메일)가 든 엑셀·CSV 를 올리면 그 회원들이 선택됩니다. 열 이름·순서는 상관없어요.</p>
                    </div>
                    <label className={`shrink-0 text-xs font-bold px-3 py-1.5 rounded-lg border border-gray-300 bg-white cursor-pointer hover:border-gray-500 ${bulkExcelReading ? 'opacity-50 pointer-events-none' : ''}`}>
                      {bulkExcelReading ? '읽는 중…' : '파일 올리기'}
                      <input type="file" accept=".xlsx,.xls,.csv" className="hidden"
                        onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) handleBulkExcel(f) }} />
                    </label>
                  </div>
                  {bulkExcel && (
                    <div className="mt-2 pt-2 border-t border-gray-200 text-[11px] text-gray-600">
                      <p className="m-0"><b>{bulkExcel.fileName}</b> — 파일 {bulkExcel.total.toLocaleString()}명 중 <b className="text-[#16a34a]">{bulkExcel.matched.toLocaleString()}명</b>을 찾아 선택했어요.</p>
                      {bulkExcel.multi > 0 && <p className="m-0 mt-0.5">같은 연락처로 계정이 여러 개인 {bulkExcel.multi.toLocaleString()}명은 이메일이 맞는 계정(없으면 가장 최근 가입 계정)을 골랐어요.</p>}
                      {bulkExcel.unmatched.length > 0 && (
                        <details className="mt-1">
                          <summary className="cursor-pointer text-red-500 font-bold">회원을 못 찾은 {bulkExcel.unmatched.length.toLocaleString()}명 (가입하지 않았거나 연락처가 다름)</summary>
                          <div className="mt-1 max-h-24 overflow-auto bg-white border border-gray-200 rounded p-2 leading-relaxed select-all">{bulkExcel.unmatched.join(', ')}</div>
                        </details>
                      )}
                    </div>
                  )}
                </div>
                <input
                  value={bulkMemberQuery}
                  onChange={(e) => setBulkMemberQuery(e.target.value)}
                  placeholder="이름·이메일·전화번호 검색"
                  className="w-full border border-gray-200 rounded-lg px-3 py-2 text-sm outline-none focus:border-[#2ED573] mb-2"
                />
                <div className="max-h-44 overflow-auto border border-gray-200 rounded-lg divide-y divide-gray-100">
                  {bulkFilteredMembers.length === 0 ? (
                    <div className="px-3 py-3 text-sm text-gray-400 text-center">검색 결과가 없습니다.</div>
                  ) : bulkFilteredMembers.slice(0, 100).map((m) => {
                    const checked = bulkSelectedIds.has(m.id)
                    return (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => toggleBulkMember(m.id)}
                        className={`w-full flex items-center gap-2 px-3 py-2 text-left border-none cursor-pointer transition-colors ${checked ? 'bg-[#2ED573]/5' : 'bg-transparent hover:bg-gray-50'}`}
                      >
                        <span className={`w-4 h-4 rounded border flex items-center justify-center shrink-0 ${checked ? 'bg-[#2ED573] border-[#2ED573]' : 'border-gray-300'}`}>
                          {checked && <i className="ti ti-check text-white text-[10px]" />}
                        </span>
                        <span className="flex-1 min-w-0 truncate text-sm text-gray-700">
                          {m.name || '이름없음'}
                          <span className="text-gray-400 text-xs ml-1.5">{m.email || m.phone || ''}</span>
                        </span>
                      </button>
                    )
                  })}
                </div>
                {bulkFilteredMembers.length > 100 && (
                  <p className="text-[11px] text-gray-400 mt-1">상위 100명만 표시됩니다. 검색으로 좁혀주세요.</p>
                )}
              </div>

              {renderGrantFields()}

              <div className="flex gap-2 pt-2">
                <button onClick={() => setBulkGrantOpen(false)}
                  className="flex-1 py-2.5 text-sm font-medium text-gray-600 bg-gray-100 rounded-lg border-none cursor-pointer hover:bg-gray-200">
                  취소
                </button>
                <button onClick={handleBulkGrant} disabled={grantSaving || !grantItemId || bulkSelectedIds.size === 0}
                  className="flex-1 py-2.5 text-sm font-medium text-white bg-[#2ED573] rounded-lg border-none cursor-pointer hover:bg-[#25B866] disabled:opacity-50">
                  {grantSaving ? '처리 중...' : `${bulkSelectedIds.size || ''}${bulkSelectedIds.size ? '명에게 ' : ''}부여하기`}
                </button>
              </div>
            </div>
          </DialogPanel>
        </div>
      </Dialog>

      {/* 환불 확인 */}
      <Dialog open={!!refundTarget} onClose={() => { setRefundTarget(null); setRefundRestoreCoupon(true) }} className="relative z-[60]">
        <div className="fixed inset-0 bg-black/30" />
        <div className="fixed inset-0 flex items-center justify-center p-4">
          <DialogPanel className="bg-white rounded-xl p-6 max-w-sm w-full shadow-xl">
            <div className="w-12 h-12 bg-yellow-50 rounded-full flex items-center justify-center mx-auto mb-3">
              <i className="ti ti-receipt-refund text-yellow-500 text-xl" />
            </div>
            <p className="text-sm font-bold text-gray-900 text-center mb-1">구매 환불</p>
            {refundTarget && (
              <>
                <p className="text-xs text-gray-400 text-center mb-4">
                  "{refundTarget.title}" 수강권이 회수되고<br />
                  {refundTarget.payment_method === 'toss'
                    ? `${refundTarget.price.toLocaleString()}원 카드 결제가 취소됩니다.`
                    : ['linkpay', 'bank', 'cash'].includes(refundTarget.payment_method ?? '')
                      ? `${refundTarget.price.toLocaleString()}원은 자동으로 돌려주지 않습니다. 링크페이(토스)·계좌에서 직접 환불해 주세요.`
                      : refundTarget.price > 0 ? `${refundTarget.price.toLocaleString()}P가 환불됩니다.` : '무료 항목입니다.'}
                </p>
                {refundTarget.coupon_id ? (
                  <label className="flex items-center gap-2 cursor-pointer bg-gray-50 rounded-lg px-3 py-2.5 mb-4">
                    <input
                      type="checkbox"
                      checked={refundRestoreCoupon}
                      onChange={(e) => setRefundRestoreCoupon(e.target.checked)}
                      className="accent-[#2ED573]"
                    />
                    <div>
                      <span className="text-sm text-gray-700">사용한 쿠폰 복구</span>
                      <p className="text-[10px] text-gray-400">이 구매에 사용된 쿠폰을 미사용 상태로 되돌립니다</p>
                    </div>
                  </label>
                ) : (
                  <div className="bg-gray-50 rounded-lg px-3 py-2.5 mb-4">
                    <p className="text-xs text-gray-400">쿠폰 없이 결제된 구매입니다</p>
                  </div>
                )}
                <div className="flex gap-2">
                  <button
                    onClick={() => { setRefundTarget(null); setRefundRestoreCoupon(true) }}
                    className="flex-1 py-2.5 text-sm font-medium text-gray-600 bg-gray-100 rounded-lg border-none cursor-pointer hover:bg-gray-200 transition-colors"
                  >
                    취소
                  </button>
                  <button
                    onClick={handleRefund}
                    disabled={refunding}
                    className="flex-1 py-2.5 text-sm font-medium text-white bg-red-500 rounded-lg border-none cursor-pointer hover:bg-red-600 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    {refunding ? '처리 중...' : '환불하기'}
                  </button>
                </div>
              </>
            )}
          </DialogPanel>
        </div>
      </Dialog>

      {/* 부분 환불(토스 카드 결제) */}
      <Dialog open={!!partialTarget} onClose={() => { if (!partialSaving) setPartialTarget(null) }} className="relative z-50">
        <div className="fixed inset-0 bg-black/40" aria-hidden="true" />
        <div className="fixed inset-0 flex items-center justify-center p-4">
          <DialogPanel className="bg-white rounded-2xl w-full max-w-sm p-6">
            <DialogTitle className="text-base font-bold text-gray-900 mb-1">부분 환불</DialogTitle>
            <p className="text-xs text-gray-500 mb-4 truncate">{partialTarget?.title} · 구매 #{partialTarget?.id}</p>
            {partialDone ? (
              <div className="text-sm">
                <p className="font-bold text-gray-900">{partialDone.refunded.toLocaleString()}원을 토스에서 환불했습니다.</p>
                <p className="text-xs text-gray-500 mt-1">토스 남은 금액 {partialDone.toss_balance.toLocaleString()}원</p>
                {partialDone.site_updated ? (
                  <p className="text-xs text-gray-600 mt-3">사이트 금액: {partialDone.site_price_before.toLocaleString()}원 → <b>{partialDone.site_price?.toLocaleString()}원</b> (기록에 남음, 수강권·기간 그대로)</p>
                ) : (
                  <div className="mt-3 rounded-lg bg-red-50 border border-red-200 p-3 text-xs text-red-700">
                    <b>사이트 금액은 바뀌지 않았습니다.</b> 토스 환불은 이미 됐으니 다시 환불하지 마세요.<br />
                    링크페이·무통장 &gt; 결제 대조에서 이 구매(#{partialDone.purchase_id})를 찾아 '맞추기'를 눌러 주세요.
                    {partialDone.site_error && <span className="block mt-1 text-red-500">({partialDone.site_error})</span>}
                  </div>
                )}
                <button onClick={() => setPartialTarget(null)} className="w-full mt-5 py-2.5 text-sm font-bold text-white bg-gray-900 rounded-lg border-none cursor-pointer">닫기</button>
              </div>
            ) : partialLoadError ? (
              <div>
                <p className="text-sm text-red-600">{partialLoadError}</p>
                <button onClick={() => setPartialTarget(null)} className="w-full mt-5 py-2.5 text-sm text-gray-600 bg-gray-100 rounded-lg border-none cursor-pointer">닫기</button>
              </div>
            ) : !partialInfo ? (
              <p className="text-sm text-gray-400 py-6 text-center">토스에서 결제 정보를 불러오는 중…</p>
            ) : (
              <>
                <dl className="grid grid-cols-2 gap-y-1.5 text-xs mb-4">
                  <dt className="text-gray-500">결제 금액(토스)</dt><dd className="text-right font-medium">{(partialInfo.toss_total ?? 0).toLocaleString()}원</dd>
                  <dt className="text-gray-500">이미 취소된 금액</dt><dd className="text-right font-medium">{partialInfo.toss_canceled.toLocaleString()}원</dd>
                  <dt className="text-gray-500">남은 금액</dt><dd className="text-right font-bold text-gray-900">{partialInfo.toss_balance.toLocaleString()}원</dd>
                  <dt className="text-gray-500">사이트 금액</dt><dd className="text-right">{partialInfo.site_price.toLocaleString()}원{partialInfo.site_price !== partialInfo.toss_balance + partialInfo.extra && <span className="block text-[10px] text-amber-600">토스와 다름(결제 대조로 먼저 맞추길 권장)</span>}</dd>
                </dl>
                <label className="text-xs text-gray-600">환불 금액(원)</label>
                <input inputMode="numeric" value={partialAmount} disabled={partialConfirm}
                  onChange={(e) => setPartialAmount(e.target.value)}
                  placeholder={`최대 ${partialInfo.toss_balance.toLocaleString()}`}
                  className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm outline-none focus:border-[#2ED573] mt-1 mb-3 disabled:bg-gray-50" />
                <label className="text-xs text-gray-600">사유(필수, 토스와 기록에 남음)</label>
                <input value={partialReason} disabled={partialConfirm} onChange={(e) => setPartialReason(e.target.value)}
                  placeholder="예: 수강생 요청 일부 환불"
                  className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm outline-none focus:border-[#2ED573] mt-1 disabled:bg-gray-50" />
                {partialConfirm && (
                  <div className="mt-4 rounded-lg bg-amber-50 border border-amber-200 p-3 text-xs text-amber-800">
                    토스에서 실제로 <b>{partialAmountNum.toLocaleString()}원</b> 환불됩니다. 되돌릴 수 없습니다.<br />
                    사이트 금액은 {partialInfo.site_price.toLocaleString()}원 → {(partialInfo.toss_balance - partialAmountNum + partialInfo.extra).toLocaleString()}원으로 바뀝니다(수강권·기간 그대로).
                  </div>
                )}
                <div className="flex gap-2 mt-5">
                  <button onClick={() => (partialConfirm ? setPartialConfirm(false) : setPartialTarget(null))} disabled={partialSaving}
                    className="flex-1 py-2.5 text-sm text-gray-600 bg-gray-100 rounded-lg border-none cursor-pointer disabled:opacity-50">
                    {partialConfirm ? '뒤로' : '취소'}
                  </button>
                  {partialConfirm ? (
                    <button onClick={runPartialRefund} disabled={partialSaving}
                      className="flex-1 py-2.5 text-sm font-bold text-white bg-red-500 rounded-lg border-none cursor-pointer disabled:opacity-50">
                      {partialSaving ? '환불 중...' : `${partialAmountNum.toLocaleString()}원 환불`}
                    </button>
                  ) : (
                    <button onClick={() => { const e = partialCheck(); if (e) toast.error(e); else setPartialConfirm(true) }}
                      className="flex-1 py-2.5 text-sm font-bold text-white bg-[#2ED573] rounded-lg border-none cursor-pointer">
                      다음
                    </button>
                  )}
                </div>
              </>
            )}
          </DialogPanel>
        </div>
      </Dialog>

      {/* 구매 금액 수정 */}
      <Dialog open={!!priceTarget} onClose={() => { if (!priceSaving) setPriceTarget(null) }} className="relative z-50">
        <div className="fixed inset-0 bg-black/40" aria-hidden="true" />
        <div className="fixed inset-0 flex items-center justify-center p-4">
          <DialogPanel className="bg-white rounded-2xl w-full max-w-sm p-6">
            <DialogTitle className="text-base font-bold text-gray-900 mb-1">구매 금액 수정</DialogTitle>
            <p className="text-xs text-gray-500 mb-4 truncate">{priceTarget?.title} · 구매 #{priceTarget?.id}</p>
            <p className="text-xs text-gray-400 mb-3">
              현재: {priceTarget?.price.toLocaleString()}원 · 수강권·기간·구매일은 그대로이고 매출 금액만 바뀝니다. 사유와 함께 기록됩니다.
            </p>
            <label className="text-xs text-gray-600">새 금액(원)</label>
            <input
              inputMode="numeric"
              value={priceValue}
              onChange={(e) => setPriceValue(e.target.value)}
              className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm outline-none focus:border-[#2ED573] mt-1 mb-3"
            />
            <label className="text-xs text-gray-600">사유(필수)</label>
            <input
              value={priceReason}
              onChange={(e) => setPriceReason(e.target.value)}
              placeholder="예: 토스 부분취소 100만 원 반영"
              className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm outline-none focus:border-[#2ED573] mt-1"
            />
            <div className="flex gap-2 mt-5">
              <button
                onClick={() => setPriceTarget(null)}
                disabled={priceSaving}
                className="flex-1 py-2.5 text-sm text-gray-600 bg-gray-100 rounded-lg border-none cursor-pointer disabled:opacity-50"
              >
                취소
              </button>
              <button
                onClick={handleSavePrice}
                disabled={priceSaving}
                className="flex-1 py-2.5 text-sm font-bold text-white bg-[#2ED573] rounded-lg border-none cursor-pointer disabled:opacity-50"
              >
                {priceSaving ? '저장 중...' : '저장'}
              </button>
            </div>
          </DialogPanel>
        </div>
      </Dialog>

      {/* 수강 기간 수정 */}
      <Dialog open={!!expiryTarget} onClose={() => { if (!expirySaving) setExpiryTarget(null) }} className="relative z-50">
        <div className="fixed inset-0 bg-black/40" aria-hidden="true" />
        <div className="fixed inset-0 flex items-center justify-center p-4">
          <DialogPanel className="bg-white rounded-2xl w-full max-w-sm p-6">
            <DialogTitle className="text-base font-bold text-gray-900 mb-1">수강 기간 수정</DialogTitle>
            <p className="text-xs text-gray-500 mb-4 truncate">{expiryTarget?.title}</p>
            <p className="text-xs text-gray-400 mb-3">
              현재: {expiryTarget?.expires_at ? `~${formatDate(expiryTarget.expires_at)}` : '무제한'} · 결제 금액·구매일은 그대로 유지됩니다.
            </p>
            <label className="flex items-center gap-2 text-sm text-gray-700 mb-3 cursor-pointer">
              <input type="checkbox" checked={expiryUnlimited} onChange={(e) => setExpiryUnlimited(e.target.checked)} />
              무제한
            </label>
            <input
              type="date"
              value={expiryDate}
              disabled={expiryUnlimited}
              onChange={(e) => setExpiryDate(e.target.value)}
              className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm outline-none focus:border-[#2ED573] disabled:bg-gray-100 disabled:text-gray-400"
            />
            <p className="text-[11px] text-gray-400 mt-1">선택한 날짜 23:59 까지 수강 가능</p>
            <div className="flex gap-2 mt-5">
              <button
                onClick={() => setExpiryTarget(null)}
                disabled={expirySaving}
                className="flex-1 py-2.5 text-sm text-gray-600 bg-gray-100 rounded-lg border-none cursor-pointer disabled:opacity-50"
              >
                취소
              </button>
              <button
                onClick={handleSaveExpiry}
                disabled={expirySaving}
                className="flex-1 py-2.5 text-sm font-bold text-white bg-[#2ED573] rounded-lg border-none cursor-pointer disabled:opacity-50"
              >
                {expirySaving ? '저장 중...' : '저장'}
              </button>
            </div>
          </DialogPanel>
        </div>
      </Dialog>

      {/* 수강권 이전 */}
      <Dialog open={!!transferTarget} onClose={() => { if (!transferSaving) setTransferTarget(null) }} className="relative z-50">
        <div className="fixed inset-0 bg-black/40" aria-hidden="true" />
        <div className="fixed inset-0 flex items-center justify-center p-4">
          <DialogPanel className="bg-white rounded-2xl w-full max-w-md p-6">
            <DialogTitle className="text-base font-bold text-gray-900 mb-1">수강권 이전</DialogTitle>
            <p className="text-xs text-gray-500 mb-1 truncate">{transferTarget?.title}</p>
            <p className="text-xs text-gray-400 mb-4">
              {viewing?.name || viewing?.email} → 다른 계정으로 옮깁니다. 결제 금액({transferTarget?.price.toLocaleString()}원)·구매일·수강 기간은 그대로이고, 삭제·재부여하지 않아 매출에서 빠지지 않습니다.
            </p>
            <label className="block text-xs font-medium text-gray-600 mb-1">받을 회원 (이메일·이름·전화번호)</label>
            <input
              value={transferQuery}
              onChange={(e) => { setTransferQuery(e.target.value); setTransferTo(null) }}
              placeholder="2글자 이상 입력"
              className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm outline-none focus:border-[#2ED573]"
            />
            {transferTo ? (
              <div className="mt-2 flex items-center justify-between rounded-lg bg-purple-50 px-3 py-2 text-sm">
                <span className="truncate"><b>{transferTo.name || '(이름 없음)'}</b> · {transferTo.email} · {transferTo.phone || '-'}</span>
                <button onClick={() => setTransferTo(null)} className="ml-2 text-xs text-gray-500 bg-transparent border-none cursor-pointer">변경</button>
              </div>
            ) : transferQuery.trim().length >= 2 && (
              <div className="mt-2 max-h-48 overflow-y-auto rounded-lg border border-gray-200">
                {transferCandidates.length === 0 ? (
                  <p className="text-xs text-gray-400 text-center py-3">일치하는 회원이 없습니다.</p>
                ) : transferCandidates.map((m) => (
                  <button
                    key={m.id}
                    onClick={() => setTransferTo(m)}
                    className="block w-full text-left px-3 py-2 text-xs bg-white hover:bg-gray-50 border-0 border-b border-solid border-gray-100 cursor-pointer"
                  >
                    <b>{m.name || '(이름 없음)'}</b> · {m.email} · {m.phone || '-'} · 가입 {formatDate(m.created_at)}
                  </button>
                ))}
              </div>
            )}
            <label className="block text-xs font-medium text-gray-600 mt-4 mb-1">사유</label>
            <input
              value={transferReason}
              onChange={(e) => setTransferReason(e.target.value)}
              className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm outline-none focus:border-[#2ED573]"
            />
            <p className="text-[11px] text-gray-400 mt-2">받을 회원이 같은 수강권을 이미 갖고 있으면 이전되지 않습니다. 포인트로 결제한 경우 포인트는 옮겨지지 않습니다.</p>
            <div className="flex gap-2 mt-5">
              <button
                onClick={() => setTransferTarget(null)}
                disabled={transferSaving}
                className="flex-1 py-2.5 text-sm text-gray-600 bg-gray-100 rounded-lg border-none cursor-pointer disabled:opacity-50"
              >
                취소
              </button>
              <button
                onClick={handleTransfer}
                disabled={transferSaving || !transferTo}
                className="flex-1 py-2.5 text-sm font-bold text-white bg-purple-600 rounded-lg border-none cursor-pointer disabled:opacity-50"
              >
                {transferSaving ? '이전 중...' : '이전하기'}
              </button>
            </div>
          </DialogPanel>
        </div>
      </Dialog>

      {/* 구매 삭제 확인 */}
      <ConfirmDialog
        isOpen={!!deleteTargetPurchase}
        onClose={() => setDeleteTargetPurchase(null)}
        onConfirm={handleDeletePurchase}
        title="구매 내역 삭제"
        message={(() => {
          const target = purchases.find((p) => p.id === deleteTargetPurchase)
          const paidWarn = target && target.price > 0
            ? ` ⚠️ 결제 금액 ${target.price.toLocaleString()}원이 매출·구매 이력에서 함께 빠집니다.`
            : ''
          return `이 구매 내역을 삭제하시겠습니까? 수강권이 회수되며 포인트는 환불되지 않습니다.${paidWarn} 수강 기간만 바꾸려면 '기간 수정', 다른 계정으로 옮기려면 '이전'을 사용하세요(삭제하지 마세요).`
        })()}
        confirmColor="red"
      />

      {/* 권한 변경 확인 */}
      <ConfirmDialog
        isOpen={!!roleTarget}
        onClose={() => setRoleTarget(null)}
        onConfirm={handleRoleChange}
        title="권한 변경"
        message={roleTarget ? `${roleTarget.name}의 권한을 ${roleTarget.newRole === 'admin' ? '관리자' : '일반회원'}으로 변경하시겠습니까?` : ''}
        confirmText="변경"
        confirmColor="green"
        icon="ti-shield"
      />

      {/* 회원 추가 모달 */}
      <Dialog open={addOpen} onClose={() => { if (!addSaving) setAddOpen(false) }} className="relative z-50">
        <div className="fixed inset-0 bg-black/50 backdrop-blur-sm" aria-hidden="true" />
        <div className="fixed inset-0 flex items-center justify-center p-4">
          <DialogPanel className="bg-white rounded-2xl p-6 max-w-md w-full shadow-2xl">
            <div className="flex items-center gap-3 mb-4">
              <div className="w-12 h-12 rounded-xl flex items-center justify-center bg-[#2ED573]/10">
                <i className="ti ti-user-plus text-xl text-[#2ED573]" />
              </div>
              <div>
                <DialogTitle className="text-base font-bold text-gray-900">회원 추가</DialogTitle>
                <p className="text-xs text-gray-500 mt-0.5">이메일 인증 없이 즉시 가입 처리됩니다.</p>
              </div>
            </div>

            <div className="space-y-3">
              <div>
                <label className="block text-xs font-medium text-gray-600 mb-1">이름 *</label>
                <input
                  type="text"
                  value={addForm.name}
                  onChange={(e) => setAddForm({ ...addForm, name: e.target.value })}
                  className="w-full px-3 py-2 border border-gray-200 rounded-lg text-sm outline-none focus:border-[#2ED573]"
                  placeholder="홍길동"
                  disabled={addSaving}
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-gray-600 mb-1">이메일 *</label>
                <input
                  type="email"
                  value={addForm.email}
                  onChange={(e) => setAddForm({ ...addForm, email: e.target.value })}
                  className="w-full px-3 py-2 border border-gray-200 rounded-lg text-sm outline-none focus:border-[#2ED573]"
                  placeholder="user@example.com"
                  autoComplete="off"
                  disabled={addSaving}
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-gray-600 mb-1">전화번호</label>
                <input
                  type="tel"
                  value={addForm.phone}
                  onChange={(e) => setAddForm({ ...addForm, phone: e.target.value })}
                  className="w-full px-3 py-2 border border-gray-200 rounded-lg text-sm outline-none focus:border-[#2ED573]"
                  placeholder="010-0000-0000"
                  disabled={addSaving}
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-gray-600 mb-1">비밀번호 * <span className="text-gray-400 font-normal">(6자 이상)</span></label>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={addForm.password}
                    onChange={(e) => setAddForm({ ...addForm, password: e.target.value })}
                    className="flex-1 px-3 py-2 border border-gray-200 rounded-lg text-sm outline-none focus:border-[#2ED573] font-mono"
                    autoComplete="off"
                    disabled={addSaving}
                  />
                  <button
                    type="button"
                    onClick={() => setAddForm({ ...addForm, password: generatePassword() })}
                    disabled={addSaving}
                    className="px-3 py-2 bg-gray-100 hover:bg-gray-200 text-gray-700 rounded-lg text-xs font-medium border-none cursor-pointer flex items-center gap-1 disabled:opacity-50"
                    title="새 비밀번호 자동 생성"
                  >
                    <i className="ti ti-refresh text-sm" /> 재생성
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard.writeText(addForm.password).then(
                        () => toast.success('비밀번호가 복사되었습니다.'),
                        () => toast.error('복사에 실패했습니다.'),
                      )
                    }}
                    disabled={addSaving || !addForm.password}
                    className="px-3 py-2 bg-gray-100 hover:bg-gray-200 text-gray-700 rounded-lg text-xs font-medium border-none cursor-pointer flex items-center gap-1 disabled:opacity-50"
                    title="클립보드에 복사"
                  >
                    <i className="ti ti-copy text-sm" /> 복사
                  </button>
                </div>
              </div>
            </div>

            <div className="flex gap-3 mt-6">
              <button
                type="button"
                onClick={() => setAddOpen(false)}
                disabled={addSaving}
                className="flex-1 px-4 py-2.5 text-sm text-gray-600 bg-gray-100 rounded-xl cursor-pointer border-none hover:bg-gray-200 transition-colors disabled:opacity-50"
              >
                취소
              </button>
              <button
                type="button"
                onClick={handleAddMember}
                disabled={addSaving || !addForm.name.trim() || !addForm.email.trim() || addForm.password.length < 6}
                className="flex-1 px-4 py-2.5 text-sm font-medium text-white bg-[#2ED573] hover:bg-[#25B866] rounded-xl cursor-pointer border-none disabled:opacity-50 transition-colors"
              >
                {addSaving ? '추가 중...' : '회원 추가'}
              </button>
            </div>
          </DialogPanel>
        </div>
      </Dialog>

      {/* 회원 탈퇴 확인 */}
      <ConfirmDialog
        isOpen={!!deleteTarget}
        onClose={() => { if (!deleting) setDeleteTarget(null) }}
        onConfirm={handleDeleteMember}
        title="회원 탈퇴"
        message={deleteTarget
          ? `${deleteTarget.name}${deleteTarget.email ? ` (${deleteTarget.email})` : ''} 회원을 탈퇴 처리하시겠습니까? 계정과 함께 프로필·구매 내역·포인트·후기 등 연관 데이터가 영구 삭제되며 되돌릴 수 없습니다.`
          : ''}
        confirmText="탈퇴 처리"
        confirmColor="red"
        icon="ti-user-x"
        loading={deleting}
      />
    </AdminLayout>
  )
}

function InfoItem({ label, value, full }: { label: string; value: string; full?: boolean }) {
  const formatted = value.includes('|') ? value.split('|').map((v) => v.trim()).join('\n') : value
  return (
    <div className={full ? 'col-span-2' : ''}>
      <p className="text-xs text-gray-400 mb-0.5">{label}</p>
      <p className="text-sm text-gray-900 whitespace-pre-line">{formatted}</p>
    </div>
  )
}
