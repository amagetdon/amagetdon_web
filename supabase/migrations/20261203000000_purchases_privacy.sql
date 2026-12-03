-- 구매 정보 외부 노출 막기 (2026-12-03)
-- 배경: 외부에서 4기 플랜별 판매 수를 실시간으로 알고 있었음.
--   비로그인으로 purchases 전체(18,931건)·get_course_plan_counts·Umami 표가 읽혔다.
-- 1~3 은 12/3 라이브 중 SQL 편집기로 먼저 적용함(다시 실행해도 같은 결과).
-- 4 는 코드 배포(건수 함수 사용) 뒤에 적용한다. 되돌리기: supabase/diagnostics/20261203_purchases_privacy_rollback.sql

-- 1) Umami 표(같은 DB public 에 있음) — 사이트는 쓰지 않고, Umami 서버는 postgres 로 접속
revoke all on table public."user", public.session, public.website, public.website_event, public.event_data,
  public.session_data, public.team, public.team_user, public.report, public._prisma_migrations,
  public.revenue, public.segment, public.link, public.pixel from anon, authenticated;

-- 2) 플랜별 판매 수 — 관리자만 실제 수, 그 외엔 정원 찬 플랜만 '마감' 판단에 필요한 값
create or replace function public.get_course_plan_counts(p_course_id integer)
returns table (plan_id integer, sold bigint)
language sql
stable
security definer
set search_path = public
as $$
  select pl.id,
    case
      when exists (select 1 from profiles where id = auth.uid() and role = 'admin') then s.cnt
      when coalesce(pl.max_enrollments, 0) > 0 and s.cnt >= pl.max_enrollments then pl.max_enrollments::bigint
      else 0::bigint
    end
  from course_plans pl
  cross join lateral (select count(*) as cnt from purchases p where p.plan_id = pl.id) s
  where pl.course_id = p_course_id;
$$;

-- 3) (취소됨) 비로그인 칸 축소는 하지 않는다. courses·ebooks 의 "구매한 강의 보기" 정책이 purchases.user_id 를 읽기 때문에
--    anon 의 user_id 권한을 빼면 비로그인 강의 상세가 권한 오류로 "찾을 수 없음"이 된다(12/3 밤~12/4 새벽 장애).
--    대신 4) 의 정책(본인·관리자만)으로 비로그인은 0건만 보인다.
grant select on table public.purchases to anon;

-- 4) 강의별 신청 건수 함수("지금 N명 신청 중"·정원) + 구매 내역은 본인·관리자만
create or replace function public.get_course_enrollment_count(p_course_id integer)
returns bigint
language sql
stable
security definer
set search_path = public
as $$
  select count(*) from purchases where course_id = p_course_id;
$$;
revoke all on function public.get_course_enrollment_count(integer) from public;
grant execute on function public.get_course_enrollment_count(integer) to anon, authenticated;

drop policy if exists purchases_select on public.purchases;
create policy purchases_select on public.purchases for select
  using (
    user_id = auth.uid()
    or exists (select 1 from profiles where id = auth.uid() and role = 'admin')
  );
