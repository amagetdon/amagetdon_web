-- 전자책도 강의처럼 '받은 뒤 오픈채팅 연결' 링크를 둔다 (12/10 대표님 지시).
-- 무료 받기·포인트 구매·카드 결제 직후 안내 창과 '내 전자책'에서 오픈채팅 입장 버튼으로 쓴다.
-- ebooks 는 칼럼별 읽기 권한이라 공개 화면이 읽을 수 있게 권한도 함께 연다.
ALTER TABLE ebooks ADD COLUMN IF NOT EXISTS after_purchase_url TEXT;
GRANT SELECT (after_purchase_url) ON ebooks TO anon, authenticated;
