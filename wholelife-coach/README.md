# WHOLELIFE 코칭봇

김나영 강사 4기 수강생 혜택(기존 GPTs 'Wholelife 설계사 코칭 GPT' 대체). 화면만 있는 정적 사이트.

- 로그인: 아마겟돈 클래스와 같은 Supabase 회원(카카오·구글). Supabase Auth의 Redirect URLs에 이 사이트 주소가 있어야 한다.
- 분석: `https://amag-class.com/api/wholelife-coach` (저장소 amagetdon/amagetdon_web 의 서버 함수). AI 키·지시문·지식 파일은 그쪽 서버에만 있다.
- 자격·횟수: DB 함수 `wholelife_status` / `wholelife_begin` (4기 course 155 구매자·관리자, 하루 리포트 5회·질문 30회).
- 고객 PDF·정보·리포트는 저장하지 않는다(브라우저 메모리에만, 새로고침하면 사라짐).
- 아마겟돈 웹 저장소(공개) 안의 별도 폴더. Vercel 은 별도 프로젝트(Root Directory = wholelife-coach). 비밀 키·지식 파일을 넣지 않는다. `src/config.ts` 의 Supabase 키는 공개용(anon) 키.
