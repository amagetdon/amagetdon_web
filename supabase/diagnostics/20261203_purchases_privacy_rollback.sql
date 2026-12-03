-- 되돌리기: 20261203000000_purchases_privacy.sql
begin;
-- 4)
drop policy if exists purchases_select on public.purchases;
create policy purchases_select on public.purchases for select using (true);
-- (건수 함수는 남겨 둬도 무해 — 코드가 사용 중)
-- 3)
grant select on table public.purchases to anon;
-- 2)
create or replace function public.get_course_plan_counts(p_course_id integer)
returns table (plan_id integer, sold bigint)
language sql stable security definer set search_path = public
as $$
  select pl.id, (select count(*) from purchases p where p.plan_id = pl.id)
    from course_plans pl
   where pl.course_id = p_course_id;
$$;
-- 1)
grant all on table public."user", public.session, public.website, public.website_event, public.event_data,
  public.session_data, public.team, public.team_user, public.report, public._prisma_migrations,
  public.revenue, public.segment, public.link, public.pixel to anon, authenticated;
commit;
