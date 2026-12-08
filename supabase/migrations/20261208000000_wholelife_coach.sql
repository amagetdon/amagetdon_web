-- Wholelife 설계사 코칭(김나영 4기 수강생 혜택) — /wholelife 화면 + /api/wholelife-coach 서버 함수
--   · 지시문·지식 파일은 이 저장소(공개)에 넣지 않는다. 내용은 ai_private_texts 표에 따로 넣고(SQL 편집기·CLI),
--     브라우저(anon·authenticated)는 읽을 수 없고 서버 함수만 service_role 로 읽는다.
--   · 고객 PDF·리포트는 저장하지 않는다. 사용 기록은 시각·회원·토큰·비용만.
--   · 이용 자격: 관리자 또는 4기(course 155) 구매 기록이 있는 회원. 하루 횟수 제한(한국 날짜 기준).

-- 1) 비공개 글 보관 — 서버 전용
create table if not exists public.ai_private_texts (
  key text primary key,
  content text not null,
  updated_at timestamptz not null default now()
);
alter table public.ai_private_texts enable row level security;
revoke all on table public.ai_private_texts from anon, authenticated;

-- 2) 사용 기록 — 내용은 저장하지 않음
create table if not exists public.wholelife_usage (
  id bigserial primary key,
  created_at timestamptz not null default now(),
  user_id uuid not null,
  kind text not null check (kind in ('report', 'followup')),
  model text,
  input_tokens integer not null default 0,
  output_tokens integer not null default 0,
  cache_read_tokens integer not null default 0,
  cache_write_tokens integer not null default 0,
  cost_usd numeric not null default 0,
  stop_reason text,
  finished_at timestamptz
);
create index if not exists wholelife_usage_user_day on public.wholelife_usage (user_id, created_at);
alter table public.wholelife_usage enable row level security;
revoke all on table public.wholelife_usage from anon, authenticated;
grant select on table public.wholelife_usage to authenticated;
drop policy if exists "admin read wholelife_usage" on public.wholelife_usage;
create policy "admin read wholelife_usage" on public.wholelife_usage for select
  using ((select public.is_admin()));

-- 3) 자격·남은 횟수 (본인 것만)
--    리포트: 하루 5회, 이어서 질문: 하루 30회 (관리자는 제한 없음)
create or replace function public.wholelife_status()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  uid uuid := auth.uid();
  admin boolean;
  enrolled boolean;
  day_start timestamptz := date_trunc('day', now() at time zone 'Asia/Seoul') at time zone 'Asia/Seoul';
  used_report integer;
  used_followup integer;
begin
  if uid is null then
    return jsonb_build_object('allowed', false, 'reason', 'login');
  end if;
  admin := public.is_admin();
  enrolled := admin or exists (
    select 1 from public.purchases p
    where p.user_id = uid and p.course_id = any (array[155])
      and (p.expires_at is null or p.expires_at > now())
  );
  select count(*) filter (where kind = 'report'), count(*) filter (where kind = 'followup')
    into used_report, used_followup
    from public.wholelife_usage where user_id = uid and created_at >= day_start;
  return jsonb_build_object(
    'allowed', enrolled,
    'reason', case when enrolled then null else 'not_enrolled' end,
    'admin', admin,
    'report_used', used_report, 'report_limit', 5,
    'followup_used', used_followup, 'followup_limit', 30
  );
end;
$$;

-- 4) 한 번 쓰기 시작(자격·횟수 확인 후 기록 한 줄) — 서버 함수가 회원 토큰으로 부름
create or replace function public.wholelife_begin(p_kind text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  uid uuid := auth.uid();
  st jsonb;
  used integer;
  lim integer;
  new_id bigint;
begin
  if p_kind not in ('report', 'followup') then
    return jsonb_build_object('ok', false, 'reason', 'bad_kind');
  end if;
  if uid is null then
    return jsonb_build_object('ok', false, 'reason', 'login');
  end if;
  perform pg_advisory_xact_lock(hashtext('wholelife:' || uid::text));
  st := public.wholelife_status();
  if not (st->>'allowed')::boolean then
    return jsonb_build_object('ok', false, 'reason', st->>'reason');
  end if;
  used := (st->>(p_kind || '_used'))::integer;
  lim := (st->>(p_kind || '_limit'))::integer;
  if not (st->>'admin')::boolean and used >= lim then
    return jsonb_build_object('ok', false, 'reason', 'limit', 'used', used, 'limit', lim);
  end if;
  insert into public.wholelife_usage (user_id, kind) values (uid, p_kind) returning id into new_id;
  return jsonb_build_object('ok', true, 'usage_id', new_id, 'used', used + 1, 'limit', lim);
end;
$$;

revoke all on function public.wholelife_status() from public, anon;
revoke all on function public.wholelife_begin(text) from public, anon;
grant execute on function public.wholelife_status() to authenticated;
grant execute on function public.wholelife_begin(text) to authenticated;

-- 되돌리기:
--   drop function if exists public.wholelife_begin(text);
--   drop function if exists public.wholelife_status();
--   drop table if exists public.wholelife_usage;
--   drop table if exists public.ai_private_texts;
