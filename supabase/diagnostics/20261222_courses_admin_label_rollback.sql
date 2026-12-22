-- 20261222000000_courses_admin_label.sql 되돌리기.
-- 먼저 이 칸을 읽는 코드(PR)를 되돌린 뒤 실행한다. 칸을 지우면 넣어 둔 관리용 이름도 같이 사라진다.
alter table public.courses drop column if exists admin_label;
