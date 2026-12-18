-- WHOLELIFE 코칭봇 이용 자격을 김나영 1~4기 전체로 넓힌다 (12/8 대표님 결정)
--   · 1~4기 유료 강의(71·72·73·74 · 103·104·105 · 155)를 한 번이라도 산 계정은 수강 기간이 끝났어도 이용 가능
--   · 사이트 기록에 없는 수강생(다른 계정으로 샀거나 사이트 밖 결제)은 관리자가
--     어드민 > 회원 관리 > 수강권 부여 에서 숨긴 상품 "WHOLELIFE 코칭봇 이용권"을 주면 이용 가능(만료일이 지나면 막힘)
--   · 관리자는 그대로 항상 이용 가능
--
-- 되돌리기: 맨 아래 주석의 "되돌리기 SQL" 을 실행

-- 1) 수동 부여용 숨긴 상품 (목록·검색·판매 모두 꺼 둠, 알림 자동 설정 안 만듦)
insert into public.courses (instructor_id, title, description, course_type, is_published, is_on_sale, is_unlisted,
                            duration_days, sale_price, original_price, default_webhooks_seeded, reviews_enabled)
select 2, 'WHOLELIFE 코칭봇 이용권', '관리자 부여 전용(판매 안 함). 김나영 1~4기 중 사이트 구매 기록이 없는 수강생에게 코칭봇 이용 자격을 준다.',
       'premium', false, false, true, null, 0, 0, true, false
where not exists (select 1 from public.courses where title = 'WHOLELIFE 코칭봇 이용권');

-- 2) 자격 판단 한 곳으로
create or replace function public.wholelife_eligible(p_uid uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce((select role = 'admin' from public.profiles where id = p_uid), false)
    or exists (
      select 1 from public.purchases p
      where p.user_id = p_uid and p.course_id = any (array[71, 72, 73, 74, 103, 104, 105, 155])
    )
    or exists (
      select 1 from public.purchases p
      join public.courses c on c.id = p.course_id
      where p.user_id = p_uid and c.title = 'WHOLELIFE 코칭봇 이용권'
        and (p.expires_at is null or p.expires_at > now())
    );
$$;
revoke all on function public.wholelife_eligible(uuid) from public, anon, authenticated;

-- 3) 사이트 화면용 자격·남은 횟수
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
  enrolled := admin or public.wholelife_eligible(uid);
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

-- 4) 커넥터 서버 전용(service_role): 키 해시 → 자격·하루 한도 확인 후 기록 한 줄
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
  used integer;
  day_start timestamptz := date_trunc('day', now() at time zone 'Asia/Seoul') at time zone 'Asia/Seoul';
begin
  select user_id into uid from public.wholelife_mcp_keys where key_hash = p_key_hash;
  if uid is null then
    return jsonb_build_object('ok', false, 'reason', 'bad_key');
  end if;
  select coalesce(role = 'admin', false) into admin from public.profiles where id = uid;
  admin := coalesce(admin, false);
  if not public.wholelife_eligible(uid) then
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

-- 권한은 기존과 같게 다시 확인
revoke all on function public.wholelife_status() from public, anon;
grant execute on function public.wholelife_status() to authenticated;
revoke all on function public.wholelife_mcp_auth(text, text) from public, anon, authenticated;
grant execute on function public.wholelife_mcp_auth(text, text) to service_role;

/* ===== 되돌리기 SQL =====
-- wholelife_status · wholelife_mcp_auth 를 20261208000000 · 20261208100000 파일의 원래 내용(course_id = any (array[155]) + 만료 확인)으로 다시 실행한 뒤:
drop function if exists public.wholelife_eligible(uuid);
-- 이용권을 준 사람이 없을 때만 상품 삭제(있으면 남겨 둠)
delete from public.courses c where c.title = 'WHOLELIFE 코칭봇 이용권'
  and not exists (select 1 from public.purchases p where p.course_id = c.id);
*/
