import { supabase } from '../lib/supabase'
import { getCached, setCache, clearCache } from '../lib/cache'
import type { Review, ReviewWithCourse } from '../types'

// 후기 공개 컬럼 — 작성자 이메일·전화(email/phone)는 화면에서 쓰지 않으며 DB 에서 조회 권한을 회수했다(개인정보).
// '*' 로 조회하면 권한 없는 컬럼까지 요청해 실패하므로 반드시 이 목록을 쓴다.
export const REVIEW_PUBLIC_COLUMNS = 'id, user_id, course_id, instructor_id, author_name, title, content, rating, is_published, created_at, is_low_rating'

export const reviewService = {
  async getAll(options?: { page?: number; perPage?: number; instructorId?: number }) {
    const page = options?.page ?? 1
    const perPage = options?.perPage ?? 8
    const from = (page - 1) * perPage
    const to = from + perPage - 1

    let query = supabase
      .from('reviews')
      .select(`${REVIEW_PUBLIC_COLUMNS}, course:courses(id, title)`, { count: 'exact' })
      .eq('is_published', true)
      // 1~2점(is_low_rating=true) 후기는 후순위로, 그 외에는 최신 날짜순으로 정렬
      .order('is_low_rating', { ascending: true })
      .order('created_at', { ascending: false })
      .range(from, to)

    if (options?.instructorId) {
      const { data: courseData } = await supabase
        .from('courses')
        .select('id')
        .eq('instructor_id', options.instructorId)
      const ids = (courseData as { id: number }[] | null)?.map((c) => c.id) || []
      if (ids.length > 0) {
        query = query.or(`instructor_id.eq.${options.instructorId},course_id.in.(${ids.join(',')})`)
      } else {
        query = query.eq('instructor_id', options.instructorId)
      }
    }

    const { data, error, count } = await query
    if (error) throw error
    return { data: data as ReviewWithCourse[], count: count ?? 0 }
  },

  async getFeatured(limit = 5) {
    const key = `reviews:featured:${limit}`
    const cached = getCached<ReviewWithCourse[]>(key)
    if (cached) return cached
    const { data, error } = await supabase
      .from('reviews')
      .select(`${REVIEW_PUBLIC_COLUMNS}, course:courses(id, title)`)
      .eq('is_published', true)
      .gte('rating', 4)
      .order('created_at', { ascending: false })
      .limit(limit)
    if (error) throw error
    return setCache(key, data as ReviewWithCourse[])
  },

  // extraCourseIds: 같은 강의의 이전 기수 등, 이 강의 상세에 후기를 함께 보여줄 강의(courses.review_course_ids)
  async getByCourse(courseId: number, page = 1, perPage = 4, extraCourseIds: number[] = []) {
    const from = (page - 1) * perPage
    const to = from + perPage - 1

    const { data, error, count } = await supabase
      .from('reviews')
      .select(REVIEW_PUBLIC_COLUMNS, { count: 'exact' })
      .in('course_id', [courseId, ...extraCourseIds])
      .eq('is_published', true)
      // 1~2점(is_low_rating=true) 후기는 후순위로, 그 외에는 최신 날짜순으로 정렬 (/reviews 와 동일)
      .order('is_low_rating', { ascending: true })
      .order('created_at', { ascending: false })
      .range(from, to)

    if (error) throw error
    return { data: data as Review[], count: count ?? 0 }
  },

  async getCourseStats(courseId: number, extraCourseIds: number[] = []) {
    const { data, error } = await supabase
      .from('reviews')
      .select('rating')
      .in('course_id', [courseId, ...extraCourseIds])
      .eq('is_published', true)
    if (error) throw error
    const ratings = (data as { rating: number }[]) || []
    const count = ratings.length
    const avg = count > 0 ? ratings.reduce((sum, r) => sum + r.rating, 0) / count : 0
    return { avgRating: avg, totalCount: count }
  },

  async getByUser(userId: string, courseId: number) {
    const { data, error } = await supabase
      .from('reviews')
      .select(REVIEW_PUBLIC_COLUMNS)
      .eq('user_id', userId)
      .eq('course_id', courseId)
      .limit(1)

    if (error) throw error
    return data.length > 0 ? (data[0] as Review) : null
  },

  invalidate() { clearCache('reviews') },

  async create(review: Omit<Review, 'id' | 'created_at' | 'is_published'>) {
    const { data, error } = await supabase
      .from('reviews')
      .insert(review as never)
      .select(REVIEW_PUBLIC_COLUMNS)
      .single()
    if (error) throw error
    this.invalidate()
    return data as Review
  },

  /** 엑셀 일괄 업로드용 — created_at 까지 지정 가능. 100건씩 끊어서 insert. */
  async createMany(rows: Omit<Review, 'id' | 'is_published'>[]) {
    if (rows.length === 0) return
    for (let i = 0; i < rows.length; i += 100) {
      const chunk = rows.slice(i, i + 100)
      const { error } = await supabase
        .from('reviews')
        .insert(chunk as never)
      if (error) throw error
    }
    this.invalidate()
  },

  async update(id: number, updates: Partial<Omit<Review, 'id' | 'created_at'>>) {
    const { data, error } = await supabase
      .from('reviews')
      .update(updates as never)
      .eq('id', id)
      .select(REVIEW_PUBLIC_COLUMNS)
      .single()
    if (error) throw error
    this.invalidate()
    return data as Review
  },

  async delete(id: number) {
    const { error } = await supabase
      .from('reviews')
      .delete()
      .eq('id', id)
    if (error) throw error
    this.invalidate()
  },
}
