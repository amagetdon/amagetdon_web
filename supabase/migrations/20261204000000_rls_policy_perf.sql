-- RLS 정책 속도 복구 (2026-12-04, SQL 편집기로 먼저 적용함)
-- 20261203 purchases_select(본인·관리자)가 auth.uid()·관리자 확인을 행마다 계산해 구매 조회가 약 4배 느려졌고,
-- 관리자 대시보드(동시 요청 80여 개)에서 courses·ebooks 가 8초 제한에 걸려 500 이 났다.
-- (select ...) 로 감싸 조회마다 한 번만 계산한다. 허용 범위는 그대로.
alter policy purchases_select on public.purchases
  using ((select public.is_admin()) or user_id = (select auth.uid()));
alter policy "Users can read purchased courses" on public.courses
  using (exists (select 1 from public.purchases where purchases.course_id = courses.id and purchases.user_id = (select auth.uid())));
alter policy "Users can read purchased ebooks" on public.ebooks
  using (exists (select 1 from public.purchases where purchases.ebook_id = ebooks.id and purchases.user_id = (select auth.uid())));
alter policy profiles_select on public.profiles
  using ((select auth.uid()) = id or (select public.is_admin()));

-- 되돌리기(느린 예전 형태, 허용 범위 동일):
-- alter policy purchases_select on public.purchases using (user_id = auth.uid() or exists (select 1 from profiles where id = auth.uid() and role = 'admin'));
-- alter policy "Users can read purchased courses" on public.courses using (exists (select 1 from purchases where purchases.course_id = courses.id and purchases.user_id = auth.uid()));
-- alter policy "Users can read purchased ebooks" on public.ebooks using (exists (select 1 from purchases where purchases.ebook_id = ebooks.id and purchases.user_id = auth.uid()));
-- alter policy profiles_select on public.profiles using ((auth.uid() = id) or (select is_admin()));
