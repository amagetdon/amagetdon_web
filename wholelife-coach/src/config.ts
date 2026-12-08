// 공개 값만(브라우저에 원래 보이는 값). 비밀 키는 이 저장소에 두지 않는다 — 분석은 서버 함수(API_BASE)가 한다.
export const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL || 'https://uxpihuccunqqtdbxszqa.supabase.co'
export const SUPABASE_ANON_KEY = import.meta.env.VITE_SUPABASE_ANON_KEY || 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InV4cGlodWNjdW5xcXRkYnhzenFhIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzQyODYwOTcsImV4cCI6MjA4OTg2MjA5N30.YWd7kk_60voUt_mHVmhdvmf2-MPlkpKZWJ5okzMw4-c'
// 분석 서버 함수 — 아마겟돈 클래스 프로젝트의 /api/wholelife-coach (그 프로젝트에 AI 키가 있음)
export const API_BASE = import.meta.env.VITE_API_BASE || 'https://amag-class.com'
export const SITE_NAME = 'WHOLELIFE 코칭봇'
