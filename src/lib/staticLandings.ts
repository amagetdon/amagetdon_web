// 받은 HTML 그대로 쓰는 랜딩(메뉴·검색에 안 나오는 화면) 설정 — /lp/:slug
// 화면은 public/lp-assets/<slug>/index.html 을 꽉 찬 화면으로 띄운다. 앱 안에서 띄워 UTM·유입 경로 기록과 픽셀이 그대로 동작한다.
// 결제·문의 버튼 주소는 각 index.html 맨 아래 CONFIG.links 와 .y-ask 에 넣는다.
// 돈작가 무료특강은 index.html 맨 아래 APPLY_URL(오픈채팅 주소)·LIVE_AT(라이브 시각) 두 줄만 고치면 된다.

export interface StaticLanding {
  /** 정적 화면 주소 */
  src: string
  title: string
  description: string
  /** 있으면 /lp/:slug 로 들어온 사람을 이 주소로 넘긴다(주소 뒤 UTM 유지). 화면 파일은 강의 상세 안에서 계속 쓴다 */
  redirect?: string
  /** 강의 상세 안에 넣었을 때 사이트 신청 흐름을 탈 링크 주소(기본 a.cta·#apply 에 더해). 예: ['#price'] */
  applyHrefs?: string[]
  /** 강의 상세 안에 넣었을 때 누르면 그 순서의 플랜(sort_order 순)을 골라 신청 흐름을 타는 가격 카드 선택자 */
  planCards?: string
  /** 강의 상세 안에 넣었을 때 누르면 신청 흐름을 타는 요소 선택자(링크가 아닌 버튼 모양 칸·그림). 예: '#cut-new-05' */
  applySelectors?: string
  /** 강의 상세 안에 넣었을 때 글자를 '지금 N명 신청 중' 숫자로 바꿀 요소 선택자 */
  countSelector?: string
  /** 시크릿 화면 — 이 랜딩을 쓰는 강의·전자책 상세에서 사이트 헤더·푸터·상담 버튼·관련 강의·상단 배너·탭 아이콘을 숨기고,
   *  제목·공유 미리보기에 사이트 이름을 붙이지 않는다(검색 노출 안 함). 목록 숨김은 어드민 강의의 '목록에서 숨기기'로 따로 켠다 */
  secret?: boolean
  /** 강의 상세의 신청 영역 맨 위(휴대폰에서는 화면 맨 위)에 강의 썸네일을 보여 준다 */
  heroThumb?: boolean
}

const EUNWOO_REPLAY = {
  title: '인스타 알고리즘 마스터클래스 · 다시보기 + 전자책',
  description: '누적 매출 20억, 유료 수강생 500명. 은퇴한 콘텐츠 제작자 은우의 400만원대 강의, 이제 다시보기와 전자책으로만 만날 수 있습니다.',
}

export const STATIC_LANDINGS: Record<string, StaticLanding> = {
  // 은우 다시보기 — 실천조사 참여자용(할인가 결제)
  'eunwoo-replay-p': { ...EUNWOO_REPLAY, src: '/lp-assets/eunwoo-replay-p/index.html' },
  // 은우 다시보기 — 미참여자용(정가 결제 + 실천조사 안내)
  'eunwoo-replay-n': { ...EUNWOO_REPLAY, src: '/lp-assets/eunwoo-replay-n/index.html' },
  // 돈작가 이승엽 무료특강(12/21 19:30) — 강의 148 상세 화면에 넣어 쓴다. /lp 주소로 오면 강의 화면으로 넘긴다
  'donjakga-free': {
    title: '돈작가 AI 사진 부업 무료특강',
    description: '폰 하나로 하는 AI 사진 부업. 12.21(월) 저녁 7:30 무료 LIVE 특강.',
    src: '/lp-assets/donjakga-free/index.html',
    redirect: '/course/148',
    secret: true,
  },
  // 최원병 PROJECT SION 2기 유료 상세 — 강의 상세 화면에 넣어 쓴다. 신청 버튼(#price)·가격 카드(온라인·오프라인)는 사이트 결제 흐름을 탄다
  'choi-sion-2': {
    title: 'PROJECT SION 2기 · 최원병 단장의 법인영업 성공공식',
    description: '정책자금 다음 5년, 사옥·수출 컨설팅 공식. 4주 마스터클래스 (온라인반·오프라인반).',
    src: '/lp-assets/choi-sion-2/index.html',
    redirect: '/course/153',
    applyHrefs: ['#price'],
    planCards: '.pcards .pk',
  },
  // 김나영 TOT 4기 유료 상세(움직이는 HTML) — 강의 155. 신청 버튼은 첫 화면 얼리버드 버튼·5번째 신청 버튼 그림.
  // 'N명이 보는 중' 의 N 은 강의 상세의 신청자 수 숫자로 채운다
  'kim-tot-4': {
    title: 'TOT 설계사의 하이엔드 세일즈 비법 4기',
    description: 'TOT 재무설계사 · 홀라이프 대표 김나영의 하이엔드 세일즈 비법 4기.',
    src: '/lp-assets/kim-tot-4/index.html',
    redirect: '/course/155',
    applySelectors: '#cut-main .pulse01, #cut-main .pulse01 + div, #cut-new-05', // + div = 버튼 위 반짝임 막
    countSelector: '[data-live="viewers"]',
  },
  // 민태훈(민로로) AI 블로그 수익화 2기 유료 상세(움직이는 HTML) — 마스터·프리미엄 플랜을 한 강의에서 고른다.
  // 첫 화면 가격 카드 두 개(마스터·프리미엄)는 그 플랜을 골라 신청, '지금 얼리버드가로 신청하기'(href="#")는 신청 흐름
  'minroro-2': {
    title: '하루 30분, 월 300만원 벌게 해준 민로로의 AI 블로그 수익화 정답지 2기',
    description: '민로로 AI 블로그 수익화 2기. 12월 17일(목) 저녁 7시 개강 · 4주. 마스터·프리미엄 플랜.',
    src: '/lp-assets/minroro-2/index.html',
    applyHrefs: ['#'],
    planCards: '#cut-00 .c0_eb-rise',
    applySelectors: '#cut-04 img[src$="e50a07f21f67.webp"]', // 중간 '강의 신청하기' 버튼 그림
    // 프리미엄 플랜 '○명 보는 중' — 그림 속 N 자리에 얹은 칸(index.html cut-09)을 신청자 수로 채운다
    countSelector: '[data-live="viewers"]',
  },
  // 돈작가 강의 총집본 전자책 유료 상세(움직이는 HTML) — 전자책 25 상세 안에 넣어 쓴다(EBOOK_STATIC_LANDINGS).
  // '지금 바로 시작하기'(a.cta)는 전자책 결제 흐름
  'donjakga-ebook': {
    title: '돈작가 강의 총집본 · AI 사진 콘텐츠 수익화 교과서',
    description: '원리부터 계정 세팅, 콘텐츠 기획, 수익화, 실전 적용까지 강의의 모든 방법론을 한 권에 담은 156쪽 전자책.',
    src: '/lp-assets/donjakga-ebook/index.html',
    redirect: '/ebook/25',
    secret: true,
  },
  // 최형기 AI 병원 홈페이지 블로그 무료특강(12/18 19:30, 움직이는 HTML) — 강의 42. 신청 버튼은 a[href="#apply"]
  'choi-ai-blog-3': {
    title: 'AI 병원 홈페이지 블로그로 월 300 벌기',
    description: 'AI 병원 홈페이지 블로그로 월 300 벌기 무료 LIVE 특강. 12.18(목) 저녁 7:30.',
    src: '/lp-assets/choi-ai-blog-3/index.html',
    redirect: '/course/42',
  },
  // 최형기 AI 병원 홈페이지 블로그 3기 유료 상세(움직이는 HTML) — 강의 159. 마스터·프리미엄 플랜을 한 강의에서 고른다.
  // 이 시안은 화면 조각마다 shadow DOM 이라 사이트가 버튼을 직접 못 찾는다 → index.html 맨 아래 연결 스크립트가
  // 조각 안 버튼을 #lp-proxy 칸(a.cta·.lp-plan·[data-live=viewers])으로 대신 눌러 준다.
  // 가격 카드·플랜 카드 → 그 플랜 신청, '지금 얼리버드가로 신청하기'·'강의 신청하기' → 신청 흐름, '문의하기' → 카카오 상담
  'choi-ai-blog-3-paid': {
    title: 'AI 병원 홈페이지 블로그로 월 300 벌기 3기',
    description: '최형기 스마트브랜딩 대표의 병원 AI 홈페이지 블로그 4주 과정. 12.26(토) 개강 · 라이브 2회 + 실무 VOD 4과목. 마스터·프리미엄 플랜.',
    src: '/lp-assets/choi-ai-blog-3-paid/index.html',
    redirect: '/course/159',
    planCards: '#lp-proxy .lp-plan',
    countSelector: '[data-live="viewers"]',
  },
  // 돈작가 이승엽 '폰 하나로 하는 AI 사진 부업' 정규과정 유료 상세(움직이는 HTML) — 강의 160. 단일 플랜(289만).
  // 이 시안도 화면 조각마다 shadow DOM → index.html 맨 아래 연결 스크립트가 조각 안 신청 버튼 4곳을 #lp-proxy a.cta 로 대신 눌러 준다.
  // 무료특강(148)과 같이 시크릿 화면
  'donjakga-paid': {
    title: '폰 하나로 하는 AI 사진 부업 | 돈작가',
    description: '얼굴 공개 없이, 직접 촬영 없이 폰 하나로 하는 AI 사진 부업. 12.27(일) 개강 · 온라인 라이브 4주.',
    src: '/lp-assets/donjakga-paid/index.html',
    redirect: '/course/160',
    secret: true,
    heroThumb: true,
  },
}

/** 전자책 상세에 넣는 받은 HTML 랜딩 — 전자책 id → STATIC_LANDINGS slug.
 *  있으면 전자책 상세의 표지·상세 이미지 자리에 이 화면을 넣고, 랜딩 안 구매 버튼(a.cta 등)은 사이트 결제 흐름을 탄다 */
export const EBOOK_STATIC_LANDINGS: Record<number, string> = {
  25: 'donjakga-ebook', // 돈작가 강의 총집본 · AI 사진 콘텐츠 수익화 교과서 (12/15, 49만 원)
}

/** 강의 상세가 시크릿 화면인지 — 받은 HTML 방식(landing_mode 가 template 아님)이고 그 랜딩이 secret 일 때 */
export function isSecretLanding(mode: unknown, doc: unknown): boolean {
  if (mode === 'template') return false
  const slug = staticLandingSlug(doc)
  return !!(slug && STATIC_LANDINGS[slug].secret)
}

/** 강의 상세에 넣은 받은 HTML 랜딩 — courses.landing_doc 이 { static: '<slug>' } 이고 등록된 slug 일 때 */
export function staticLandingSlug(doc: unknown): string | null {
  if (!doc || typeof doc !== 'object') return null
  const slug = (doc as { static?: unknown }).static
  return typeof slug === 'string' && Object.prototype.hasOwnProperty.call(STATIC_LANDINGS, slug) ? slug : null
}
