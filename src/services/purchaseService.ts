import { supabase } from '../lib/supabase'
import type { Purchase } from '../types'
import { CURRICULUM_PUBLIC_COLUMNS, withCurriculumVideos } from './courseService'
import { EBOOK_PUBLIC_COLUMNS } from './ebookService'

export const purchaseService = {
  async getByUser(userId: string) {
    const { data, error } = await supabase
      .from('purchases')
      .select('*')
      .eq('user_id', userId)
      .order('purchased_at', { ascending: false })
    if (error) throw error
    return data as Purchase[]
  },

  async getMyClassroom(userId: string) {
    const { data, error } = await supabase
      .from('purchases')
      .select(`
        *,
        course:courses(
          *,
          instructor:instructors(id, name),
          curriculum_items(${CURRICULUM_PUBLIC_COLUMNS})
        )
      `)
      .eq('user_id', userId)
      .not('course_id', 'is', null)
      .order('purchased_at', { ascending: false })
    if (error) throw error
    // 영상 주소는 서버 함수로 — 만료 전 구매 강의만 받아진다
    type Row = { id: number; plan_id?: number | null; course: { id: number; curriculum_items?: { id: number; cohort_no?: number | null }[] } | null }
    // 기수제 재신청으로 같은 강의 신청이 여러 줄일 수 있다 — 강의당 가장 최근 줄만 보여 준다 (최근 순 정렬이라 처음 만난 줄)
    const seen = new Set<number>()
    const rows = ((data ?? []) as unknown as Row[]).filter((r) => {
      const cid = r.course?.id
      if (cid == null) return true
      if (seen.has(cid)) return false
      seen.add(cid)
      return true
    })
    const courseIds = [...new Set(rows.map((r) => r.course?.id).filter((x): x is number => !!x))]
    // 기수별 커리큘럼 — 이 구매가 속한 기수의 항목(과 공통 항목)만 보여 준다. 조회가 실패하면 나누지 않고 그대로 둔다(영상 주소는 서버가 따로 막는다).
    let cohortOf: Map<number, number | null> | null = null
    if (courseIds.length > 0) {
      const { data: ks, error: kErr } = await supabase.rpc('get_my_purchase_cohorts' as never, { p_course_ids: courseIds } as never)
      if (!kErr) cohortOf = new Map(((ks ?? []) as { purchase_id: number; cohort_no: number | null }[]).map((k) => [Number(k.purchase_id), k.cohort_no]))
    }
    // 플랜 강의 — 내 플랜에서 꺼 둔 항목은 숨긴다. 조회가 실패하면(플랜 SQL 적용 전) 나누지 않는다(영상 주소는 서버가 따로 막는다).
    let planIdsOf: Map<number, number[] | null> | null = null
    if (courseIds.length > 0) {
      const { data: pi, error: pErr } = await supabase.from('curriculum_items').select('id, plan_ids' as never).in('course_id', courseIds)
      if (!pErr) planIdsOf = new Map(((pi ?? []) as unknown as { id: number; plan_ids: number[] | null }[]).map((x) => [x.id, x.plan_ids]))
    }
    const planOk = (r: Row, itemId: number) => {
      const ids = planIdsOf?.get(itemId)
      return !ids || ids.length === 0 || (r.plan_id != null && ids.includes(r.plan_id))
    }
    const mine = (r: Row) => (r.course?.curriculum_items ?? []).filter((i) =>
      (cohortOf == null || i.cohort_no == null || i.cohort_no === cohortOf.get(r.id)) && planOk(r, i.id))
    const allItems = rows.flatMap(mine)
    const merged = new Map((await withCurriculumVideos(courseIds, allItems)).map((i) => [i.id, i]))
    return rows.map((r) => (r.course
      ? { ...r, course: { ...r.course, curriculum_items: mine(r).map((i) => merged.get(i.id) ?? i) } }
      : r)) as typeof data
  },

  async getMyEbooks(userId: string) {
    const { data, error } = await supabase
      .from('purchases')
      .select(`
        *,
        ebook:ebooks(
          ${EBOOK_PUBLIC_COLUMNS},
          instructor:instructors(id, name)
        )
      `)
      .eq('user_id', userId)
      .not('ebook_id', 'is', null)
      .order('purchased_at', { ascending: false })
    if (error) throw error
    return data
  },

  // 강의별 신청(구매) 건수 — '지금 N명 신청 중'·정원 판단용. 구매 내역은 본인·관리자만 읽을 수 있어
  // 건수만 돌려주는 서버 함수로 센다. 함수가 아직 없으면(SQL 적용 전) 예전 방식으로 센다.
  async countByCourse(courseId: number): Promise<number> {
    const { data, error } = await supabase.rpc('get_course_enrollment_count' as never, { p_course_id: courseId } as never)
    if (!error && data != null) return Number(data)
    const { count } = await supabase.from('purchases').select('id', { count: 'exact', head: true }).eq('course_id', courseId)
    return count ?? 0
  },

  async checkOwnership(
    userId: string,
    courseId?: number | null,
    ebookId?: number | null
  ): Promise<boolean> {
    let query = supabase
      .from('purchases')
      .select('id', { count: 'exact', head: true })
      .eq('user_id', userId)

    if (courseId) {
      query = query.eq('course_id', courseId)
    } else if (ebookId) {
      query = query.eq('ebook_id', ebookId)
    } else {
      return false
    }

    const { count, error } = await query
    if (error) throw error
    return (count ?? 0) > 0
  },

  // 강의 상세의 '이미 신청' 판단 — 기수제 무료 강의는 진행 중인 기수에 신청했는지만 본다
  // (지난 기수 신청자는 다시 신청할 수 있어야 그 기수 신청으로 잡힌다). 그 외 강의는 checkOwnership 과 같다.
  // 서버 함수 has_current_enrollment 가 없거나 실패하면 예전 방식(구매 기록 유무)으로 판단한다.
  async checkCourseEnrollment(userId: string, courseId: number): Promise<boolean> {
    const { data, error } = await supabase.rpc('has_current_enrollment' as never, { p_course_id: courseId } as never)
    if (error || typeof data !== 'boolean') return this.checkOwnership(userId, courseId)
    return data
  },

  // 포인트 구매 — 서버 함수 purchase_with_points 가 가격(정가·할인 기간)·쿠폰을 DB 값으로 다시 계산하고
  // 포인트 차감·구매 행·쿠폰 사용 처리·포인트 로그·수강 적립을 한 트랜잭션으로 처리한다.
  // 반환값의 final_price 가 실제 차감액(화면 계산과 다르면 서버 값이 기준).
  async purchaseWithPoints(
    item: { courseId?: number | null; ebookId?: number | null },
    couponId?: number | null,
    planId?: number | null,
  ): Promise<{ final_price: number; price: number; discount: number; balance: number }> {
    const kind = item.courseId ? 'course' : item.ebookId ? 'ebook' : null
    const id = item.courseId ?? item.ebookId
    if (!kind || !id) throw new Error('잘못된 상품입니다.')
    // 플랜은 고른 경우에만 보낸다 (플랜이 없는 강의는 지금과 같은 호출)
    const args = { p_kind: kind, p_id: id, p_coupon_id: couponId ?? null, ...(planId ? { p_plan_id: planId } : {}) }
    const { data, error } = await supabase.rpc('purchase_with_points' as never, args as never)
    if (error) throw new Error(error.message || '구매에 실패했습니다.')
    return data as unknown as { final_price: number; price: number; discount: number; balance: number }
  },


  // 무료 신청 — 서버 함수 enroll_free 가 DB 값으로 무료 여부·판매 중·모집 기간·정원·보유를 검사하고
  // 구매 행 생성 + 수강 적립까지 처리한다(브라우저가 purchases·포인트를 직접 바꾸지 않음).
  // 수강 기간·제목·적립금도 서버가 DB 값으로 정한다.
  async enrollFree(item: { courseId?: number | null; ebookId?: number | null }): Promise<void> {
    const kind = item.courseId ? 'course' : item.ebookId ? 'ebook' : null
    const id = item.courseId ?? item.ebookId
    if (!kind || !id) throw new Error('잘못된 상품입니다.')
    const { error } = await supabase.rpc('enroll_free' as never, { p_kind: kind, p_id: id } as never)
    if (error) throw new Error(error.message || '등록에 실패했습니다.')
  },

}

