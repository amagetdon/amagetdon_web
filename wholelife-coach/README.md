# WHOLELIFE 코칭봇

김나영 강사 4기 수강생 혜택(기존 GPTs 'Wholelife 설계사 코칭 GPT' 대체). 화면만 있는 정적 사이트.

- 하는 일: 로그인 → 4기 확인 → 개인 커넥터 주소 발급(다시 만들면 이전 주소 막힘) → Claude / ChatGPT 연결 안내 → 리포트 시작 양식.
- 리포트는 수강생 본인의 Claude·ChatGPT 가 쓰고, 판정·출력 골격·화법은 커넥터 서버(원격 MCP)가 준다.
  커넥터 서버 코드는 비공개 저장소 `wholelife-mcp`(Supabase Edge Function `wholelife-mcp`). 지식 파일은 운영 DB `ai_private_texts`(서버 전용)에만 있다.
- 로그인: 아마겟돈 클래스와 같은 Supabase 회원(카카오·구글). Supabase Auth 의 Redirect URLs 에 이 사이트 주소가 있어야 한다.
- 자격: DB 함수 `wholelife_status`(4기 course 155 구매자·관리자). 키: `wholelife_issue_mcp_key` / `wholelife_mcp_key_info`, 커넥터 서버 전용 `wholelife_mcp_auth`(하루 300회 남용 방지선).
- 아마겟돈 웹 저장소(공개) 안의 별도 폴더. Vercel 은 별도 프로젝트(Root Directory = wholelife-coach). 비밀 키·지식 파일을 넣지 않는다. `src/config.ts` 의 Supabase 키는 공개용(anon) 키.
