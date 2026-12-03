-- 강의 상세 수강 후기에 함께 보여줄 강의(같은 강의의 이전 기수 등)
-- 되돌리기: ALTER TABLE courses DROP COLUMN IF EXISTS review_course_ids;
ALTER TABLE courses
  ADD COLUMN IF NOT EXISTS review_course_ids INTEGER[] NOT NULL DEFAULT '{}';

-- 김나영 TOT 4기(155): 1~3기 유료 강의 후기 합치기
UPDATE courses SET review_course_ids = '{71,72,73,74,103,104,105}' WHERE id = 155;
