-- 수강생에게 보이는 강의 제목(title)에서 기수 표기를 뺀다 (12/22 대표님 지시).
-- 기수는 어드민 전용 '관리용 이름'(admin_label)에만 남는다.
-- 대상: 제목이 "[N기] …" 로 시작하거나 "… N기" / "… - N기" 로 끝나는 강의 32개와, 그 강의에 연결된 일정표 행(제목이 같은 것만).
-- 이미 결제된 구매 내역의 이름은 바뀌지 않는다.
-- 되돌리기: supabase/diagnostics/20261222_course_titles_drop_cohort_rollback.sql
begin;

update public.schedules s
set title = btrim(regexp_replace(regexp_replace(c.title, '^\[\d+기\]\s*', ''), '\s*(-\s*)?\d+기$', ''))
from public.courses c
where s.course_id = c.id and s.title = c.title and c.title ~ '(^\[\d+기\])|(\d+기$)';

update public.courses
set title = btrim(regexp_replace(regexp_replace(title, '^\[\d+기\]\s*', ''), '\s*(-\s*)?\d+기$', ''))
where title ~ '(^\[\d+기\])|(\d+기$)';

commit;

select count(*) as "기수가 남은 제목 수 (0 이어야 함)" from public.courses where title ~ '\d+기';
