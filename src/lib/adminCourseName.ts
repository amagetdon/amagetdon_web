// 어드민에서만 쓰는 강의 표시 이름.
// courses.admin_label(관리용 이름)이 있으면 그것을, 없으면 수강생에게 보이는 제목(title)을 쓴다.
// 구매 내역·알림톡·결제창에 들어가는 이름은 항상 title 이다 — 여기 값을 넣지 않는다.
type Named = { title: string; admin_label?: string | null; instructor?: { name?: string | null } | null }

export function adminCourseName(c: Named | null | undefined, fallback = ''): string {
  if (!c) return fallback
  const label = (c.admin_label ?? '').trim()
  return label || c.title
}

// 관리용 이름이 없을 때만 앞에 [강사명] 을 붙인다 (관리용 이름에는 강사명이 이미 들어 있다).
export function adminCourseNameWithInstructor(c: Named | null | undefined, fallback = ''): string {
  if (!c) return fallback
  const label = (c.admin_label ?? '').trim()
  if (label) return label
  return `${c.instructor?.name ? `[${c.instructor.name}] ` : ''}${c.title}`
}

// 검색어가 제목·관리용 이름·강사명 중 하나에 들어 있는지.
export function adminCourseMatches(c: Named, q: string): boolean {
  const s = q.trim().toLowerCase()
  if (!s) return true
  return c.title.toLowerCase().includes(s)
    || (c.admin_label ?? '').toLowerCase().includes(s)
    || (c.instructor?.name ?? '').toLowerCase().includes(s)
}
