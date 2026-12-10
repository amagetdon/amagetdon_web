-- 되돌리기: 전자책 오픈채팅 링크 칼럼 제거.
-- 주의: 사이트 코드(EBOOK_PUBLIC_COLUMNS)가 이 칼럼을 읽으므로 코드를 먼저 되돌린 뒤 실행한다.
REVOKE SELECT (after_purchase_url) ON ebooks FROM anon, authenticated;
ALTER TABLE ebooks DROP COLUMN IF EXISTS after_purchase_url;
