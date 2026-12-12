-- WHOLELIFE 코칭봇 커넥터(원격 MCP) — 수강생별 개인 커넥터 주소(키)
--   · 수강생은 코칭봇 사이트에 로그인해 개인 주소를 받는다(4기 구매자·관리자만). 다시 발급하면 이전 주소는 막힌다.
--   · DB 에는 키 원문이 아니라 SHA-256 해시만 둔다. 커넥터 서버(Supabase Edge Function, service_role)가 해시로 회원을 찾는다.
--   · 커넥터 호출은 wholelife_usage(kind='mcp')에 시각·회원·도구 이름만 남긴다(고객 계약 정보는 남기지 않음).

create extension if not exists pgcrypto with schema extensions;

create table if not exists public.wholelife_mcp_keys (
  user_id uuid primary key,
  key_hash text not null unique,
  created_at timestamptz not null default now()
);
alter table public.wholelife_mcp_keys enable row level security;
revoke all on table public.wholelife_mcp_keys from anon, authenticated;

-- 사용 기록에 커넥터 호출 종류 추가 + 도구 이름 칸
alter table public.wholelife_usage drop constraint if exists wholelife_usage_kind_check;
alter table public.wholelife_usage add constraint wholelife_usage_kind_check check (kind in ('report', 'followup', 'mcp'));
alter table public.wholelife_usage add column if not exists tool text;

-- 개인 키 발급(본인) — 원문은 이때 한 번만 돌려준다
create or replace function public.wholelife_issue_mcp_key()
returns jsonb
language plpgsql
volatile
security definer
set search_path = public, extensions
as $$
declare
  uid uuid := auth.uid();
  st jsonb;
  raw text;
begin
  if uid is null then
    return jsonb_build_object('ok', false, 'reason', 'login');
  end if;
  st := public.wholelife_status();
  if not (st->>'allowed')::boolean then
    return jsonb_build_object('ok', false, 'reason', st->>'reason');
  end if;
  raw := 'wl_' || encode(extensions.gen_random_bytes(24), 'hex');
  insert into public.wholelife_mcp_keys (user_id, key_hash, created_at)
  values (uid, encode(extensions.digest(raw, 'sha256'), 'hex'), now())
  on conflict (user_id) do update set key_hash = excluded.key_hash, created_at = now();
  return jsonb_build_object('ok', true, 'key', raw);
end;
$$;

-- 키가 있는지(원문은 돌려주지 않음)
create or replace function public.wholelife_mcp_key_info()
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object('has_key', exists (select 1 from public.wholelife_mcp_keys where user_id = auth.uid()),
    'created_at', (select created_at from public.wholelife_mcp_keys where user_id = auth.uid()));
$$;

-- 커넥터 서버 전용(service_role): 키 해시 → 자격·하루 한도 확인 후 기록 한 줄
--   하루 300회(남용 방지선) · 관리자 제한 없음 · 4기 구매 기록이 사라지면 키도 쓸 수 없다
create or replace function public.wholelife_mcp_auth(p_key_hash text, p_tool text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  uid uuid;
  admin boolean;
  enrolled boolean;
  used integer;
  day_start timestamptz := date_trunc('day', now() at time zone 'Asia/Seoul') at time zone 'Asia/Seoul';
begin
  select user_id into uid from public.wholelife_mcp_keys where key_hash = p_key_hash;
  if uid is null then
    return jsonb_build_object('ok', false, 'reason', 'bad_key');
  end if;
  select coalesce(role = 'admin', false) into admin from public.profiles where id = uid;
  admin := coalesce(admin, false);
  enrolled := admin or exists (
    select 1 from public.purchases p
    where p.user_id = uid and p.course_id = any (array[155])
      and (p.expires_at is null or p.expires_at > now())
  );
  if not enrolled then
    return jsonb_build_object('ok', false, 'reason', 'not_enrolled');
  end if;
  if p_tool is not null then
    perform pg_advisory_xact_lock(hashtext('wholelife:' || uid::text));
    select count(*) into used from public.wholelife_usage where user_id = uid and kind = 'mcp' and created_at >= day_start;
    if not admin and used >= 300 then
      return jsonb_build_object('ok', false, 'reason', 'limit');
    end if;
    insert into public.wholelife_usage (user_id, kind, tool) values (uid, 'mcp', left(p_tool, 60));
  end if;
  return jsonb_build_object('ok', true);
end;
$$;

revoke all on function public.wholelife_issue_mcp_key() from public, anon;
revoke all on function public.wholelife_mcp_key_info() from public, anon;
revoke all on function public.wholelife_mcp_auth(text, text) from public, anon, authenticated;
grant execute on function public.wholelife_issue_mcp_key() to authenticated;
grant execute on function public.wholelife_mcp_key_info() to authenticated;
grant execute on function public.wholelife_mcp_auth(text, text) to service_role;

-- 되돌리기:
--   drop function if exists public.wholelife_mcp_auth(text, text);
--   drop function if exists public.wholelife_mcp_key_info();
--   drop function if exists public.wholelife_issue_mcp_key();
--   alter table public.wholelife_usage drop column if exists tool;
--   alter table public.wholelife_usage drop constraint if exists wholelife_usage_kind_check;
--   alter table public.wholelife_usage add constraint wholelife_usage_kind_check check (kind in ('report', 'followup'));
--   drop table if exists public.wholelife_mcp_keys;
