// 공개 값만(브라우저에 원래 보이는 값). 비밀 키는 이 저장소에 두지 않는다.
export const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL || 'https://uxpihuccunqqtdbxszqa.supabase.co'
export const SUPABASE_ANON_KEY = import.meta.env.VITE_SUPABASE_ANON_KEY || 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InV4cGlodWNjdW5xcXRkYnhzenFhIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzQyODYwOTcsImV4cCI6MjA4OTg2MjA5N30.YWd7kk_60voUt_mHVmhdvmf2-MPlkpKZWJ5okzMw4-c'
// 커넥터(원격 MCP) 서버 — 수강생 개인 주소는 이 뒤에 ?key=… 를 붙인다
export const MCP_URL = `${SUPABASE_URL}/functions/v1/wholelife-mcp`
export const SITE_NAME = 'WHOLELIFE 코칭봇'
