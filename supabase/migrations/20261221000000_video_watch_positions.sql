-- 강의실 영상 이어보기: 수강생이 영상을 어디까지 봤는지 계정 기준으로 저장한다.
-- 커리큘럼 항목 하나에 영상이 여러 개일 수 있어 (회원, 커리큘럼 항목, 영상 키)마다 한 줄.
-- 되돌리기: supabase/diagnostics/20261221_video_watch_positions_rollback.sql

create table if not exists public.video_watch_positions (
  user_id uuid not null references auth.users(id) on delete cascade,
  curriculum_item_id bigint not null references public.curriculum_items(id) on delete cascade,
  video_key text not null check (char_length(video_key) between 1 and 64),
  position_sec integer not null default 0 check (position_sec >= 0),
  duration_sec integer check (duration_sec is null or duration_sec >= 0),
  updated_at timestamptz not null default now(),
  primary key (user_id, curriculum_item_id, video_key)
);

alter table public.video_watch_positions enable row level security;

drop policy if exists video_watch_positions_select on public.video_watch_positions;
create policy video_watch_positions_select on public.video_watch_positions
  for select to authenticated
  using (user_id = (select auth.uid()) or (select is_admin()));

drop policy if exists video_watch_positions_insert on public.video_watch_positions;
create policy video_watch_positions_insert on public.video_watch_positions
  for insert to authenticated
  with check (user_id = (select auth.uid()));

drop policy if exists video_watch_positions_update on public.video_watch_positions;
create policy video_watch_positions_update on public.video_watch_positions
  for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

revoke all on public.video_watch_positions from anon;
grant select, insert, update on public.video_watch_positions to authenticated;
