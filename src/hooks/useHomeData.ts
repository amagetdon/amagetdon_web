import { useQuery } from '@tanstack/react-query'
import { supabase } from '../lib/supabase'
import { REVIEW_PUBLIC_COLUMNS } from '../services/reviewService'
import { EBOOK_PUBLIC_COLUMNS } from '../services/ebookService'
import { withTimeout } from '../lib/fetchWithTimeout'
import type {
  Banner,
  CourseWithInstructor,
  EbookWithInstructor,
  Instructor,
  Result,
  ReviewWithCourse,
  ScheduleWithDetails,
} from '../types'

interface HomeData {
  heroBanners: Banner[]
  freeEbooks: EbookWithInstructor[]
  freeCourses: CourseWithInstructor[]
  premiumCourses: CourseWithInstructor[]
  instructors: Instructor[]
  results: Result[]
  reviews: ReviewWithCourse[]
  schedules: ScheduleWithDetails[]
  bottomLinks: Banner[]
}

const EMPTY: HomeData = {
  heroBanners: [],
  freeEbooks: [],
  freeCourses: [],
  premiumCourses: [],
  instructors: [],
  results: [],
  reviews: [],
  schedules: [],
  bottomLinks: [],
}

async function fetchHomeData(year: number, month: number): Promise<HomeData> {
  const startDate = new Date(year, month - 1, 1).toISOString()
  const endDate = new Date(year, month, 0, 23, 59, 59).toISOString()

  const queries = [
    supabase.from('banners').select('*').eq('page_key', 'hero').eq('is_published', true).order('sort_order').then((r) => r),
    // 전자책·리얼 성과는 RLS 에 "관리자 전체 읽기" 정책이 공개 정책과 OR 로 합쳐져 있어 프론트에서 is_published 를
    // 걸지 않으면 관리자 계정에서만 비공개 항목이 노출됨 → 강의·후기·배너와 동일하게 명시 필터.
    supabase.from('ebooks').select(`${EBOOK_PUBLIC_COLUMNS}, instructor:instructors(id, name)`).eq('is_free', true).eq('is_published', true).eq('is_unlisted', false).order('sort_order').order('created_at', { ascending: false }).then((r) => r),
    // 무료 클래스 목록에는 pre_alert (사전 알림 신청) 강의도 함께 노출 — 무료강의와 동일 카테고리, 알림톡만 분기.
    // pre_alert 강의는 enrollment_start 가 미래여도 노출해야 함 (오픈 전 신청 받기 의도) → OR 절에 pre_alert 우회 추가.
    supabase.from('courses').select('*, instructor:instructors(id, name)').in('course_type', ['free', 'pre_alert']).eq('is_published', true).eq('is_unlisted', false).or(`course_type.eq.pre_alert,enrollment_start.is.null,enrollment_start.lte.${new Date().toISOString()}`).order('scheduled_at', { ascending: false, nullsFirst: false }).order('sort_order', { ascending: true }).order('created_at', { ascending: false }).then((r) => r),
    supabase.from('courses').select('*, instructor:instructors(id, name)').eq('course_type', 'premium').eq('is_published', true).eq('is_unlisted', false).or(`enrollment_start.is.null,enrollment_start.lte.${new Date().toISOString()}`).order('scheduled_at', { ascending: false, nullsFirst: false }).order('sort_order', { ascending: true }).order('created_at', { ascending: false }).then((r) => r),
    supabase.from('instructors').select('*').order('sort_order').then((r) => r),
    supabase.from('results').select('*').eq('is_published', true).order('sort_order').order('created_at', { ascending: false }).limit(20).then((r) => r),
    supabase.from('reviews').select(`${REVIEW_PUBLIC_COLUMNS}, course:courses(id, title)`).eq('is_published', true).eq('rating', 5).order('created_at', { ascending: false }).limit(30).then((r) => r),
    supabase.from('schedules').select('*, course:courses(id, title, is_unlisted), instructor:instructors(id, name, image_url, thumbnail_url)').eq('is_hidden', false).gte('scheduled_at', startDate).lte('scheduled_at', endDate).order('scheduled_at').then((r) => r),
    supabase.from('banners').select('*').eq('page_key', 'bottom_links').eq('is_published', true).order('sort_order').then((r) => r),
  ]

  const results = await Promise.allSettled(queries.map((q) => withTimeout(q, 15000)))
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const getData = (r: PromiseSettledResult<any>) => (r.status === 'fulfilled' ? (r.value.data ?? []) : [])
  const [hero, ebooks, courses, premiumCoursesRes, instructors, resultData, reviews, schedules, bottomLinks] = results

  return {
    heroBanners: getData(hero) as Banner[],
    freeEbooks: getData(ebooks) as EbookWithInstructor[],
    freeCourses: getData(courses) as CourseWithInstructor[],
    premiumCourses: getData(premiumCoursesRes) as CourseWithInstructor[],
    instructors: getData(instructors) as Instructor[],
    results: getData(resultData) as Result[],
    reviews: getData(reviews) as ReviewWithCourse[],
    // 목록에서 숨긴 강의(is_unlisted)의 일정은 메인 달력에도 안 보이게
    schedules: (getData(schedules) as ScheduleWithDetails[]).filter((s) => !s.course?.is_unlisted),
    bottomLinks: getData(bottomLinks) as Banner[],
  }
}

export function useHomeData(year: number, month: number) {
  const q = useQuery<HomeData>({
    queryKey: ['home-data', year, month],
    queryFn: () => fetchHomeData(year, month),
    // 홈 데이터는 비교적 오래 유지 — 탐색 중 반복 fetch 방지
    staleTime: 60_000,
  })
  return { data: q.data ?? EMPTY, loading: q.isLoading }
}
