import { useState, useEffect } from 'react'
import { adminCourseName } from '../../lib/adminCourseName'
import toast from 'react-hot-toast'
import { withTimeout } from '../../lib/fetchWithTimeout'
import { useVisibilityRefresh } from '../../hooks/useVisibilityRefresh'
import AdminLayout from '../../components/admin/AdminLayout'
import AdminFormModal from '../../components/admin/AdminFormModal'
import ConfirmDialog from '../../components/admin/ConfirmDialog'
import ImageUploader from '../../components/admin/ImageUploader'
import { couponService } from '../../services/couponService'
import { supabase } from '../../lib/supabase'
import CustomEventOverrideEditor from '../../components/admin/CustomEventOverrideEditor'
import type { Coupon } from '../../types'
import { courseDiscountMap, couponValueLabel } from '../../lib/coupon'

// 강의별 할인액 편집값 → 저장값 (빈 칸·0원 줄은 버림, 남는 게 없으면 null)
function cleanCourseDiscounts(v: unknown): Record<string, number> | null {
  if (!v || typeof v !== 'object') return null
  const out: Record<string, number> = {}
  for (const [k, n] of Object.entries(v as Record<string, unknown>)) {
    const id = Number(k), amt = Math.floor(Number(n))
    if (Number.isInteger(id) && id > 0 && amt > 0) out[String(id)] = amt
  }
  return Object.keys(out).length > 0 ? out : null
}

interface ProductLite { id: number; title: string; admin_label?: string | null }

const COUPON_EVENT_CODES = ['coupon_issued', 'coupon_expiring_d3', 'coupon_expiring_d1', 'coupon_expired']

function couponSampleVars(c: Coupon): Array<{ name: string; code: string; sample: string }> {
  const expires = c.expires_at
    ? new Date(c.expires_at).toLocaleDateString('ko-KR', { timeZone: 'Asia/Seoul' })
    : c.use_days
    ? `발급 후 ${c.use_days}일`
    : '무기한'
  const value = couponValueLabel(c)
  return [
    { name: '쿠폰명', code: 'coupon_name', sample: c.title },
    { name: '쿠폰명', code: 'TITLE', sample: c.title },
    { name: '할인', code: 'coupon_value', sample: value },
    { name: '만료일', code: 'expires_at', sample: expires },
    { name: '이름', code: 'ITEM1', sample: '홍길동' },
    { name: '이름', code: 'user_name', sample: '홍길동' },
    { name: '연락처', code: 'ITEM2', sample: '010-1234-5678' },
    { name: '연락처(하이픈X)', code: 'ITEM2_NOH', sample: '01012345678' },
  ]
}

export default function AdminCoupons() {
  const [coupons, setCoupons] = useState<Coupon[]>([])
  const [courses, setCourses] = useState<ProductLite[]>([])
  const [ebooks, setEbooks] = useState<ProductLite[]>([])
  const [loading, setLoading] = useState(true)
  const [editing, setEditing] = useState<Record<string, unknown> | null>(null)
  const [saving, setSaving] = useState(false)
  const [deleteTarget, setDeleteTarget] = useState<number | null>(null)
  const [webhookTarget, setWebhookTarget] = useState<Coupon | null>(null)

  const fetchData = async () => {
    try {
      setLoading(true)
      const [data, coursesRes, ebooksRes] = await withTimeout(Promise.all([
        couponService.getAll(),
        supabase.from('courses').select('id, title, admin_label').order('sort_order').order('created_at', { ascending: false }),
        supabase.from('ebooks').select('id, title').order('sort_order').order('created_at', { ascending: false }),
      ]))
      setCoupons(data)
      setCourses((coursesRes.data ?? []) as ProductLite[])
      setEbooks((ebooksRes.data ?? []) as ProductLite[])
    } catch {
      toast.error('데이터를 불러오는데 실패했습니다.')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => { fetchData() }, [])
  useVisibilityRefresh(fetchData)

  const handleSave = async () => {
    if (!editing || !editing.title || !editing.code) {
      toast.error('제목과 쿠폰 코드는 필수입니다.')
      return
    }
    const courseDiscounts = editing.applies_to === 'course' ? cleanCourseDiscounts(editing.course_discounts) : null
    try {
      setSaving(true)
      if (editing.id) {
        const { id, created_at, _expiryMode, ...updates } = editing
        void created_at; void _expiryMode
        await couponService.update(id as number, { ...updates, course_discounts: courseDiscounts, ...(courseDiscounts ? { course_id: null } : {}) } as Partial<Coupon>)
        toast.success('쿠폰이 수정되었습니다.')
      } else {
        await couponService.create({
          title: editing.title as string,
          description: (editing.description as string) || null,
          discount_type: (editing.discount_type as 'fixed' | 'percent') || 'fixed',
          discount_value: Number(editing.discount_value) || 0,
          min_purchase: Number(editing.min_purchase) || 0,
          max_discount: editing.max_discount ? Number(editing.max_discount) : null,
          brand_name: (editing.brand_name as string) || null,
          banner_image_url: (editing.banner_image_url as string) || null,
          banner_bg_color: (editing.banner_bg_color as string) || null,
          banner_text_color: (editing.banner_text_color as string) || null,
          code: editing.code as string,
          max_claims: editing.max_claims ? Number(editing.max_claims) : null,
          use_days: editing.use_days ? Number(editing.use_days) : null,
          expires_at: (editing.expires_at as string) || null,
          is_published: editing.is_published !== false,
          applies_to: ((editing.applies_to as 'all' | 'course' | 'ebook') || 'all'),
          course_id: editing.applies_to === 'course' && editing.course_id && !courseDiscounts ? Number(editing.course_id) : null,
          course_discounts: courseDiscounts,
          ebook_id: editing.applies_to === 'ebook' && editing.ebook_id ? Number(editing.ebook_id) : null,
          redirect_url: ((editing.redirect_url as string) || '').trim() || null,
        })
        toast.success('새 쿠폰이 등록되었습니다.')
      }
      setEditing(null)
      await fetchData()
    } catch {
      toast.error('저장에 실패했습니다.')
    } finally {
      setSaving(false)
    }
  }

  const handleDelete = async () => {
    if (!deleteTarget) return
    try {
      await couponService.delete(deleteTarget)
      toast.success('쿠폰이 삭제되었습니다.')
      setDeleteTarget(null)
      await fetchData()
    } catch {
      toast.error('삭제에 실패했습니다.')
    }
  }

  const scopeLabel = (c: Coupon): string => {
    if (c.applies_to === 'all') return ''
    if (c.applies_to === 'course') {
      const map = courseDiscountMap(c)
      if (map) {
        return '강의별: ' + Object.entries(map).map(([id, amt]) => `${adminCourseName(courses.find((cs) => cs.id === Number(id)), `#${id}`)} -${Number(amt).toLocaleString()}원`).join(' / ')
      }
      if (!c.course_id) return '강의 전체'
      const target = courses.find((cs) => cs.id === c.course_id)
      return `강의: ${adminCourseName(target, `#${c.course_id}`)}`
    }
    if (c.applies_to === 'ebook') {
      if (!c.ebook_id) return '전자책 전체'
      const target = ebooks.find((eb) => eb.id === c.ebook_id)
      return `전자책: ${target?.title ?? `#${c.ebook_id}`}`
    }
    return ''
  }

  const generateCode = () => {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
    let code = ''
    for (let i = 0; i < 8; i++) code += chars[Math.floor(Math.random() * chars.length)]
    return code
  }

  return (
    <AdminLayout>
      <div className="flex items-center justify-between mb-6">
        <div>
          <h1 className="text-2xl font-bold text-gray-900">쿠폰 관리</h1>
          <p className="text-sm text-gray-500 mt-1">전자책 페이지 하단에 표시되는 쿠폰을 관리합니다.</p>
        </div>
        <button
          onClick={() => setEditing({
            title: '',
            description: '',
            discount_type: 'fixed',
            discount_value: 1000,
            min_purchase: 0,
            max_discount: null,
            brand_name: '',
            banner_image_url: '',
            banner_bg_color: '#c0e3d1',
            banner_text_color: '#171717',
            code: generateCode(),
            max_claims: null,
            use_days: null,
            expires_at: '',
            is_published: true,
            applies_to: 'all',
            course_id: null,
            ebook_id: null,
            redirect_url: '',
          })}
          className="bg-[#2ED573] text-white px-4 py-2 rounded-xl text-sm font-bold cursor-pointer border-none hover:bg-[#25B866] transition-colors shadow-sm shadow-[#2ED573]/20 flex items-center gap-1.5"
        >
          <i className="ti ti-plus text-sm" /> 쿠폰 추가
        </button>
      </div>

      {loading ? (
        <div className="bg-white rounded-xl shadow-sm p-4 space-y-3">
          {[1, 2, 3].map((i) => <div key={i} className="animate-pulse h-16 bg-gray-100 rounded" />)}
        </div>
      ) : coupons.length === 0 ? (
        <div className="bg-white rounded-xl shadow-sm p-12 text-center text-gray-400">등록된 쿠폰이 없습니다.</div>
      ) : (
        <div className="bg-white rounded-xl shadow-sm overflow-hidden">
          <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-gray-50">
              <tr>
                <th className="px-4 py-3 text-left font-bold text-gray-600">쿠폰</th>
                <th className="px-4 py-3 text-center font-bold text-gray-600">할인</th>
                <th className="px-4 py-3 text-center font-bold text-gray-600">조건</th>
                <th className="px-4 py-3 text-center font-bold text-gray-600">코드</th>
                <th className="px-4 py-3 text-center font-bold text-gray-600">발급</th>
                <th className="px-4 py-3 text-center font-bold text-gray-600">기간</th>
                <th className="px-4 py-3 text-center font-bold text-gray-600">상태</th>
                <th className="px-4 py-3 text-center font-bold text-gray-600">관리</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {coupons.map((c) => {
                const expired = c.expires_at && new Date(c.expires_at) < new Date()
                return (
                  <tr key={c.id} className="hover:bg-gray-50">
                    <td className="px-4 py-3">
                      <p className="font-bold text-gray-900">{c.title}</p>
                      <div className="flex items-center gap-1.5 mt-0.5 flex-wrap">
                        {c.brand_name && <p className="text-xs text-gray-400">{c.brand_name}</p>}
                        {c.applies_to !== 'all' && (
                          <span className="text-[10px] px-1.5 py-0.5 rounded bg-blue-50 text-blue-600 max-w-[260px] truncate" title={scopeLabel(c)}>
                            {scopeLabel(c)}
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="px-4 py-3 text-center">
                      <span className="font-bold text-gray-900">{courseDiscountMap(c) ? couponValueLabel(c) : c.discount_type === 'percent' ? `${c.discount_value}%` : `${c.discount_value.toLocaleString()}원`}</span>
                      {c.discount_type === 'percent' && c.max_discount && (
                        <p className="text-[10px] text-gray-400">최대 {c.max_discount.toLocaleString()}원</p>
                      )}
                    </td>
                    <td className="px-4 py-3 text-center text-xs text-gray-400">
                      {c.min_purchase > 0 ? `${c.min_purchase.toLocaleString()}P 이상` : '제한 없음'}
                    </td>
                    <td className="px-4 py-3 text-center">
                      <code className="bg-gray-100 px-2 py-0.5 rounded text-xs">{c.code}</code>
                    </td>
                    <td className="px-4 py-3 text-center text-gray-500">
                      {c.claims_count}{c.max_claims ? `/${c.max_claims}` : ''}
                    </td>
                    <td className="px-4 py-3 text-center text-xs text-gray-400">
                      {c.expires_at ? new Date(c.expires_at).toLocaleDateString('ko-KR', { timeZone: 'Asia/Seoul' }) : c.use_days ? `발급 후 ${c.use_days}일` : '무기한'}
                    </td>
                    <td className="px-4 py-3 text-center">
                      <span className={`text-[10px] px-2 py-0.5 rounded-full ${
                        expired ? 'bg-red-100 text-red-600' :
                        c.is_published ? 'bg-green-100 text-green-700' : 'bg-gray-100 text-gray-500'
                      }`}>
                        {expired ? '만료' : c.is_published ? '공개' : '비공개'}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-center">
                      <div className="flex items-center justify-center gap-1">
                        <button onClick={() => setWebhookTarget(c)}
                          className="w-8 h-8 flex items-center justify-center rounded-lg text-gray-400 hover:text-emerald-600 hover:bg-emerald-50 bg-transparent border-none cursor-pointer transition-colors" aria-label="알림톡 설정" title="알림톡 설정">
                          <i className="ti ti-message-circle text-sm" />
                        </button>
                        <button onClick={() => setEditing(c as unknown as Record<string, unknown>)}
                          className="w-8 h-8 flex items-center justify-center rounded-lg text-gray-400 hover:text-blue-500 hover:bg-blue-50 bg-transparent border-none cursor-pointer transition-colors" aria-label="수정">
                          <i className="ti ti-pencil text-sm" />
                        </button>
                        <button onClick={() => setDeleteTarget(c.id)}
                          className="w-8 h-8 flex items-center justify-center rounded-lg text-gray-400 hover:text-red-500 hover:bg-red-50 bg-transparent border-none cursor-pointer transition-colors" aria-label="삭제">
                          <i className="ti ti-trash text-sm" />
                        </button>
                      </div>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
          </div>
        </div>
      )}

      {/* 쿠폰 편집 모달 */}
      <AdminFormModal isOpen={!!editing} onClose={() => setEditing(null)} title={editing?.id ? '쿠폰 수정' : '새 쿠폰 등록'} onSubmit={handleSave} loading={saving}>
        {editing && (
          <div className="grid grid-cols-2 max-sm:grid-cols-1 gap-4">
            <div className="col-span-2 max-sm:col-span-1">
              <label className="text-sm font-bold block mb-1">쿠폰 제목 *</label>
              <textarea value={(editing.title as string) || ''} onChange={(e) => setEditing({ ...editing, title: e.target.value })}
                placeholder="고객님을 위한 혜택&#10;10원 이상 결제 시 사용 가능" rows={2}
                className="w-full border border-gray-300 rounded-xl px-3 py-2.5 text-sm outline-none focus:border-[#2ED573] focus:ring-2 focus:ring-[#2ED573]/10 transition-all resize-none" />
              <p className="text-xs text-gray-400 mt-1">줄바꿈으로 제목을 구분할 수 있습니다.</p>
            </div>
            <div>
              <label className="text-sm font-bold block mb-1">브랜드명</label>
              <input value={(editing.brand_name as string) || ''} onChange={(e) => setEditing({ ...editing, brand_name: e.target.value })}
                placeholder="아마겟돈"
                className="w-full border border-gray-300 rounded-xl px-3 py-2.5 text-sm outline-none focus:border-[#2ED573] focus:ring-2 focus:ring-[#2ED573]/10 transition-all" />
            </div>
            <div>
              <label className="text-sm font-bold block mb-1">설명</label>
              <input value={(editing.description as string) || ''} onChange={(e) => setEditing({ ...editing, description: e.target.value })}
                placeholder="알림받기 동의 고객 상품중복할인"
                className="w-full border border-gray-300 rounded-xl px-3 py-2.5 text-sm outline-none focus:border-[#2ED573] focus:ring-2 focus:ring-[#2ED573]/10 transition-all" />
            </div>
            <div>
              <label className="text-sm font-bold block mb-1">할인 타입</label>
              <div className="flex gap-2">
                <button type="button" onClick={() => setEditing({ ...editing, discount_type: 'fixed' })}
                  className={`flex-1 py-2 rounded-lg text-sm font-medium border cursor-pointer transition-colors ${
                    (editing.discount_type || 'fixed') === 'fixed' ? 'bg-gray-900 text-white border-gray-900' : 'bg-white text-gray-500 border-gray-200'
                  }`}>
                  정액 (원)
                </button>
                <button type="button" onClick={() => setEditing({ ...editing, discount_type: 'percent' })}
                  className={`flex-1 py-2 rounded-lg text-sm font-medium border cursor-pointer transition-colors ${
                    editing.discount_type === 'percent' ? 'bg-gray-900 text-white border-gray-900' : 'bg-white text-gray-500 border-gray-200'
                  }`}>
                  정률 (%)
                </button>
              </div>
            </div>
            <div>
              <label className="text-sm font-bold block mb-1">할인 금액/비율 *</label>
              <input type="number" value={(editing.discount_value as number) ?? 0} onChange={(e) => setEditing({ ...editing, discount_value: Number(e.target.value) })}
                className="w-full border border-gray-300 rounded-xl px-3 py-2.5 text-sm outline-none focus:border-[#2ED573] focus:ring-2 focus:ring-[#2ED573]/10 transition-all" />
            </div>
            <div>
              <label className="text-sm font-bold block mb-1">최소 결제 금액</label>
              <input type="number" value={(editing.min_purchase as number) ?? 0} onChange={(e) => setEditing({ ...editing, min_purchase: Number(e.target.value) })}
                placeholder="0"
                className="w-full border border-gray-300 rounded-xl px-3 py-2.5 text-sm outline-none focus:border-[#2ED573] focus:ring-2 focus:ring-[#2ED573]/10 transition-all" />
              <p className="text-xs text-gray-400 mt-1">0이면 제한 없음</p>
            </div>
            <div>
              <label className={`text-sm font-bold block mb-1 ${editing.discount_type !== 'percent' ? 'text-gray-300' : ''}`}>최대 할인 금액</label>
              <input type="number" value={(editing.max_discount as number) ?? ''} onChange={(e) => setEditing({ ...editing, max_discount: e.target.value ? Number(e.target.value) : null })}
                placeholder="무제한"
                disabled={editing.discount_type !== 'percent'}
                className={`w-full border border-gray-300 rounded-xl px-3 py-2.5 text-sm outline-none focus:border-[#2ED573] focus:ring-2 focus:ring-[#2ED573]/10 transition-all ${editing.discount_type !== 'percent' ? 'bg-gray-50 text-gray-300 cursor-not-allowed' : ''}`} />
              <p className="text-xs text-gray-400 mt-1">정률 할인 시 최대 할인 상한 (비워두면 무제한)</p>
            </div>
            <div className="col-span-2 max-sm:col-span-1">
              <label className="text-sm font-bold block mb-1.5">적용 범위</label>
              <div className="flex gap-2 mb-3">
                <button type="button" onClick={() => setEditing({ ...editing, applies_to: 'all', course_id: null, ebook_id: null })}
                  className={`flex-1 py-2 rounded-lg text-sm font-medium border cursor-pointer transition-colors ${((editing.applies_to as string) || 'all') === 'all' ? 'bg-gray-900 text-white border-gray-900' : 'bg-white text-gray-500 border-gray-200'}`}>
                  전체
                </button>
                <button type="button" onClick={() => setEditing({ ...editing, applies_to: 'course', ebook_id: null })}
                  className={`flex-1 py-2 rounded-lg text-sm font-medium border cursor-pointer transition-colors ${editing.applies_to === 'course' ? 'bg-gray-900 text-white border-gray-900' : 'bg-white text-gray-500 border-gray-200'}`}>
                  강의
                </button>
                <button type="button" onClick={() => setEditing({ ...editing, applies_to: 'ebook', course_id: null })}
                  className={`flex-1 py-2 rounded-lg text-sm font-medium border cursor-pointer transition-colors ${editing.applies_to === 'ebook' ? 'bg-gray-900 text-white border-gray-900' : 'bg-white text-gray-500 border-gray-200'}`}>
                  전자책
                </button>
              </div>
              {editing.applies_to === 'course' && !editing.course_discounts && (
                <select value={(editing.course_id as number | null) ?? ''} onChange={(e) => setEditing({ ...editing, course_id: e.target.value ? Number(e.target.value) : null })}
                  className="w-full border border-gray-300 rounded-xl px-3 py-2.5 text-sm outline-none focus:border-[#2ED573] focus:ring-2 focus:ring-[#2ED573]/10 transition-all bg-white">
                  <option value="">전체 강의에 적용</option>
                  {courses.map((c) => <option key={c.id} value={c.id}>{adminCourseName(c)}</option>)}
                </select>
              )}
              {editing.applies_to === 'course' && (() => {
                const rows = Object.entries((editing.course_discounts as Record<string, number> | null) ?? {})
                const setRows = (next: Array<[string, number]>) =>
                  setEditing({ ...editing, course_id: null, course_discounts: next.length > 0 ? Object.fromEntries(next) : null })
                return (
                  <div className="mt-3 rounded-xl border border-gray-200 p-3">
                    <p className="text-sm font-bold mb-1">강의별 할인액 <span className="font-normal text-gray-400">(선택)</span></p>
                    <p className="text-xs text-gray-400 mb-2">쿠폰 한 장을 여러 강의에 다른 금액으로 쓸 때. 넣으면 아래 강의에만 쓸 수 있고, 위 할인 금액 대신 강의마다 적은 금액만큼 할인됩니다.</p>
                    {rows.map(([cid, amt], i) => (
                      <div key={i} className="flex gap-2 mb-2">
                        <select value={cid} onChange={(e) => { const next = [...rows]; next[i] = [e.target.value, amt]; setRows(next) }}
                          className="flex-1 min-w-0 border border-gray-300 rounded-lg px-2 py-2 text-sm bg-white">
                          <option value="">강의 선택</option>
                          {courses.map((c) => <option key={c.id} value={String(c.id)}>{adminCourseName(c)}</option>)}
                        </select>
                        <input type="number" min={0} value={amt || ''} placeholder="할인액(원)"
                          onChange={(e) => { const next = [...rows]; next[i] = [cid, Number(e.target.value) || 0]; setRows(next) }}
                          className="w-36 border border-gray-300 rounded-lg px-2 py-2 text-sm" />
                        <button type="button" onClick={() => setRows(rows.filter((_, j) => j !== i))}
                          className="px-2 text-gray-400 hover:text-red-500 cursor-pointer"><i className="ti ti-x" /></button>
                      </div>
                    ))}
                    <button type="button" disabled={rows.some(([k]) => k === '')} onClick={() => setRows([...rows, ['', 0]])}
                      className="text-xs font-bold text-[#2ED573] cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed">+ 강의 추가</button>
                  </div>
                )
              })()}
              {editing.applies_to === 'ebook' && (
                <select value={(editing.ebook_id as number | null) ?? ''} onChange={(e) => setEditing({ ...editing, ebook_id: e.target.value ? Number(e.target.value) : null })}
                  className="w-full border border-gray-300 rounded-xl px-3 py-2.5 text-sm outline-none focus:border-[#2ED573] focus:ring-2 focus:ring-[#2ED573]/10 transition-all bg-white">
                  <option value="">전체 전자책에 적용</option>
                  {ebooks.map((e) => <option key={e.id} value={e.id}>{e.title}</option>)}
                </select>
              )}
              <p className="text-xs text-gray-400 mt-1">분류 안에서 특정 상품만 적용하려면 위에서 골라주세요. 비워두면 분류 전체에 적용됩니다.</p>
            </div>
            <div className="col-span-2 max-sm:col-span-1">
              <label className="text-sm font-bold block mb-1">쿠폰 받기 후 이동 링크</label>
              <input
                type="url"
                value={(editing.redirect_url as string) || ''}
                onChange={(e) => setEditing({ ...editing, redirect_url: e.target.value })}
                placeholder="https://pf.kakao.com/_xxxxx"
                className="w-full border border-gray-300 rounded-xl px-3 py-2.5 text-sm outline-none focus:border-[#2ED573] focus:ring-2 focus:ring-[#2ED573]/10 transition-all"
              />
              <p className="text-xs text-gray-400 mt-1">쿠폰 받기 성공 시 이동시킬 채널 링크. 비워두면 이동하지 않습니다.</p>
            </div>
            <div>
              <label className="text-sm font-bold block mb-1">쿠폰 코드 *</label>
              <div className="flex gap-2">
                <input value={(editing.code as string) || ''} onChange={(e) => setEditing({ ...editing, code: e.target.value.toUpperCase() })}
                  className="flex-1 border border-gray-300 rounded-xl px-3 py-2.5 text-sm outline-none focus:border-[#2ED573] focus:ring-2 focus:ring-[#2ED573]/10 transition-all font-mono" />
                <button type="button" onClick={() => setEditing({ ...editing, code: generateCode() })}
                  className="px-3 py-2 border border-gray-300 rounded-xl text-xs text-gray-500 bg-white hover:bg-gray-50 cursor-pointer whitespace-nowrap">
                  자동생성
                </button>
              </div>
            </div>
            <div>
              <label className="text-sm font-bold block mb-1">최대 발급 수</label>
              <input type="number" value={(editing.max_claims as number) ?? ''} onChange={(e) => setEditing({ ...editing, max_claims: e.target.value ? Number(e.target.value) : null })}
                placeholder="무제한"
                className="w-full border border-gray-300 rounded-xl px-3 py-2.5 text-sm outline-none focus:border-[#2ED573] focus:ring-2 focus:ring-[#2ED573]/10 transition-all" />
              <p className="text-xs text-gray-400 mt-1">비워두면 무제한</p>
            </div>
            <div className="col-span-2 max-sm:col-span-1">
              <label className="text-sm font-bold block mb-1.5">유효기간 방식</label>
              <div className="flex gap-2 mb-3">
                <button type="button" onClick={() => setEditing({ ...editing, use_days: null, expires_at: editing.expires_at, _expiryMode: 'date' })}
                  className={`flex-1 py-2 rounded-lg text-sm font-medium border cursor-pointer transition-colors ${(editing._expiryMode || (editing.expires_at ? 'date' : editing.use_days ? 'days' : 'none')) === 'date' ? 'bg-gray-900 text-white border-gray-900' : 'bg-white text-gray-500 border-gray-200'}`}>
                  만료일 지정
                </button>
                <button type="button" onClick={() => setEditing({ ...editing, expires_at: null, use_days: editing.use_days || 30, _expiryMode: 'days' })}
                  className={`flex-1 py-2 rounded-lg text-sm font-medium border cursor-pointer transition-colors ${(editing._expiryMode || (editing.use_days ? 'days' : 'none')) === 'days' ? 'bg-gray-900 text-white border-gray-900' : 'bg-white text-gray-500 border-gray-200'}`}>
                  발급 후 D-day
                </button>
                <button type="button" onClick={() => setEditing({ ...editing, expires_at: null, use_days: null, _expiryMode: 'none' })}
                  className={`flex-1 py-2 rounded-lg text-sm font-medium border cursor-pointer transition-colors ${(editing._expiryMode || (!editing.expires_at && !editing.use_days ? 'none' : '')) === 'none' ? 'bg-gray-900 text-white border-gray-900' : 'bg-white text-gray-500 border-gray-200'}`}>
                  무기한
                </button>
              </div>
              {(editing._expiryMode || (editing.expires_at ? 'date' : editing.use_days ? 'days' : 'none')) === 'date' && (
                <div>
                  <input type="date" value={(editing.expires_at as string)?.split('T')[0] || ''} onChange={(e) => setEditing({ ...editing, expires_at: e.target.value ? `${e.target.value}T23:59:59+09:00` : null })}
                    className="w-full border border-gray-300 rounded-xl px-3 py-2.5 text-sm outline-none focus:border-[#2ED573] focus:ring-2 focus:ring-[#2ED573]/10 transition-all" />
                  <p className="text-xs text-gray-400 mt-1">해당 날짜까지 사용 가능</p>
                </div>
              )}
              {(editing._expiryMode || (editing.use_days ? 'days' : '')) === 'days' && (
                <div>
                  <div className="flex items-center gap-2">
                    <input type="number" value={(editing.use_days as number) ?? 30} onChange={(e) => setEditing({ ...editing, use_days: Number(e.target.value) || null })}
                      className="w-full border border-gray-300 rounded-xl px-3 py-2.5 text-sm outline-none focus:border-[#2ED573] focus:ring-2 focus:ring-[#2ED573]/10 transition-all" />
                    <span className="text-sm text-gray-500 shrink-0">일</span>
                  </div>
                  <p className="text-xs text-gray-400 mt-1">쿠폰 발급(받기) 후 N일간 사용 가능</p>
                </div>
              )}
            </div>
            <div>
              <label className="text-sm font-bold block mb-1">배너 배경색</label>
              <div className="flex gap-2 items-center">
                <input type="color" value={(editing.banner_bg_color as string) || '#c0e3d1'}
                  onChange={(e) => setEditing({ ...editing, banner_bg_color: e.target.value })}
                  className="w-10 h-10 rounded-lg border border-gray-300 cursor-pointer" />
                <input value={(editing.banner_bg_color as string) || '#c0e3d1'}
                  onChange={(e) => setEditing({ ...editing, banner_bg_color: e.target.value })}
                  className="flex-1 border border-gray-300 rounded-xl px-3 py-2.5 text-sm outline-none focus:border-[#2ED573] focus:ring-2 focus:ring-[#2ED573]/10 transition-all font-mono" />
              </div>
            </div>
            <div>
              <label className="text-sm font-bold block mb-1">텍스트 색상</label>
              <div className="flex gap-2 items-center">
                <input type="color" value={(editing.banner_text_color as string) || '#171717'}
                  onChange={(e) => setEditing({ ...editing, banner_text_color: e.target.value })}
                  className="w-10 h-10 rounded-lg border border-gray-300 cursor-pointer" />
                <input value={(editing.banner_text_color as string) || '#171717'}
                  onChange={(e) => setEditing({ ...editing, banner_text_color: e.target.value })}
                  className="flex-1 border border-gray-300 rounded-xl px-3 py-2.5 text-sm outline-none focus:border-[#2ED573] focus:ring-2 focus:ring-[#2ED573]/10 transition-all font-mono" />
              </div>
            </div>
            <div>
              <label className="text-sm font-bold block mb-1">배너 이미지</label>
              <ImageUploader bucket="coupons" path={`${editing.id || 'new'}-${Date.now()}`}
                currentUrl={editing.banner_image_url as string} onUpload={(url) => setEditing({ ...editing, banner_image_url: url })} className="h-[100px]" />
            </div>
            <div className="col-span-2 max-sm:col-span-1">
              <label className="flex items-center gap-2 text-sm cursor-pointer">
                <input type="checkbox" checked={editing.is_published !== false} onChange={(e) => setEditing({ ...editing, is_published: e.target.checked })} className="accent-[#2ED573]" />
                공개
              </label>
            </div>

            {/* 미리보기 */}
            <div className="col-span-2 max-sm:col-span-1">
              <p className="text-xs text-gray-400 mb-2">미리보기</p>
              <div className="rounded-xl overflow-hidden flex" style={{ backgroundColor: (editing.banner_bg_color as string) || '#c0e3d1' }}>
                <div className="flex-1 flex items-center gap-4 p-5">
                  <div className="bg-white rounded-xl p-4 text-center shrink-0 shadow-sm min-w-[120px]">
                    {(editing.brand_name as string) && <p className="text-[10px] font-bold text-gray-500 mb-0.5">{editing.brand_name as string}</p>}
                    <p className="text-xl font-black text-gray-900">
                      {editing.discount_type === 'percent' ? `${editing.discount_value}%` : `${Number(editing.discount_value || 0).toLocaleString()}원`}
                    </p>
                    <p className="text-[9px] text-gray-400 mt-0.5">{(editing.description as string) || '할인 쿠폰'}</p>
                    <div className="mt-2 px-3 py-1 bg-[#2ED573] text-white text-[10px] font-bold rounded-full inline-block">쿠폰 받기</div>
                  </div>
                  <p className="text-base font-black leading-snug whitespace-pre-line" style={{ color: (editing.banner_text_color as string) || '#171717' }}>{(editing.title as string) || '쿠폰 제목'}</p>
                </div>
              </div>
            </div>
          </div>
        )}
      </AdminFormModal>

      <ConfirmDialog
        isOpen={!!deleteTarget}
        onClose={() => setDeleteTarget(null)}
        onConfirm={handleDelete}
        title="쿠폰 삭제"
        message="이 쿠폰을 삭제하시겠습니까?"
      />

      {/* 쿠폰별 알림톡 override 모달 */}
      {webhookTarget && (
        <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50 p-4"
          onMouseDown={(e) => { if (e.target === e.currentTarget) setWebhookTarget(null) }}>
          <div className="bg-white rounded-2xl shadow-xl w-full max-w-3xl max-h-[90vh] overflow-y-auto p-6">
            <div className="flex items-center justify-between mb-4">
              <div>
                <h3 className="text-lg font-bold text-gray-900">쿠폰별 알림톡 설정</h3>
                <p className="text-xs text-gray-500 mt-0.5">이 쿠폰에만 적용되는 전용 템플릿을 설정할 수 있습니다.</p>
              </div>
              <button onClick={() => setWebhookTarget(null)} className="text-gray-400 hover:text-gray-600 bg-transparent border-none cursor-pointer">
                <i className="ti ti-x text-xl" />
              </button>
            </div>
            <CustomEventOverrideEditor
              scope="coupon"
              scopeId={webhookTarget.id}
              eventCodes={COUPON_EVENT_CODES}
              autoVars={couponSampleVars(webhookTarget)}
              contextBanner={
                <div className="space-y-0.5">
                  <div><strong>{webhookTarget.title}</strong></div>
                  <div className="text-[11px] text-blue-700">
                    할인: {webhookTarget.discount_type === 'percent' ? `${webhookTarget.discount_value}%` : `${webhookTarget.discount_value.toLocaleString()}원`}
                    {' · '}
                    만료: {webhookTarget.expires_at ? new Date(webhookTarget.expires_at).toLocaleDateString('ko-KR', { timeZone: 'Asia/Seoul' }) : webhookTarget.use_days ? `발급 후 ${webhookTarget.use_days}일` : '무기한'}
                  </div>
                </div>
              }
            />
          </div>
        </div>
      )}
    </AdminLayout>
  )
}
