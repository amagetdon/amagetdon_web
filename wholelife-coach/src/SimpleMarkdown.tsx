import { Fragment, type ReactNode } from 'react'

// 아주 작은 마크다운 표시: 제목(#~####), 표(| a | b |), **굵게**, 목록(- · 1.), 인용(>), 구분선(---), 줄바꿈.
// HTML 은 그리지 않는다(글자 그대로) — AI 답을 안전하게 보여 주는 용도.
function inline(text: string): ReactNode[] {
  return text.split(/(\*\*[^*]+\*\*)/g).map((part, i) =>
    part.startsWith('**') && part.endsWith('**') && part.length > 4
      ? <strong key={i}>{part.slice(2, -2)}</strong>
      : <Fragment key={i}>{part}</Fragment>)
}

export default function SimpleMarkdown({ text }: { text: string }) {
  const lines = text.split('\n')
  const out: ReactNode[] = []
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    if (/^\s*\|.*\|\s*$/.test(line)) {
      const rows: string[][] = []
      while (i < lines.length && /^\s*\|.*\|\s*$/.test(lines[i])) {
        const cells = lines[i].trim().slice(1, -1).split('|').map((c) => c.trim())
        if (!cells.every((c) => /^:?-{2,}:?$/.test(c))) rows.push(cells)
        i++
      }
      i--
      out.push(
        <div key={`t${i}`} className="overflow-x-auto my-3">
          <table className="text-[13px] border-collapse min-w-full">
            <tbody>
              {rows.map((r, ri) => (
                <tr key={ri} className={ri === 0 ? 'bg-gray-50 font-bold' : ''}>
                  {r.map((c, ci) => <td key={ci} className="border border-gray-200 px-2 py-1.5 align-top tabular-nums">{inline(c)}</td>)}
                </tr>
              ))}
            </tbody>
          </table>
        </div>,
      )
      continue
    }
    const h = line.match(/^(#{1,4}) (.*)$/)
    if (h) {
      const size = h[1].length <= 2 ? 'text-lg mt-6 mb-2' : 'text-base mt-4 mb-1'
      out.push(<div key={i} className={`font-bold ${size}`}>{inline(h[2])}</div>)
      continue
    }
    if (/^\s*(-{3,}|\*{3,})\s*$/.test(line)) { out.push(<hr key={i} className="my-4 border-gray-200" />); continue }
    if (/^\s*> ?/.test(line)) { out.push(<div key={i} className="border-l-4 border-gray-200 pl-3 text-gray-600">{inline(line.replace(/^\s*> ?/, ''))}</div>); continue }
    const ul = line.match(/^(\s*)[-*] (.*)$/)
    if (ul) { out.push(<div key={i} className="flex gap-1.5" style={{ paddingLeft: 4 + ul[1].length * 6 }}><span>•</span><span>{inline(ul[2])}</span></div>); continue }
    const ol = line.match(/^(\s*)(\d+[.)]) (.*)$/)
    if (ol) { out.push(<div key={i} className="flex gap-1.5" style={{ paddingLeft: 4 + ol[1].length * 6 }}><span>{ol[2]}</span><span>{inline(ol[3])}</span></div>); continue }
    out.push(line.trim() ? <div key={i}>{inline(line)}</div> : <div key={i} className="h-2" />)
  }
  return <>{out}</>
}
