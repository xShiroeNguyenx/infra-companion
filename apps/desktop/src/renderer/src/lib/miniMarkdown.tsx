import { useEffect, useRef, useState, type ReactNode } from 'react'
import { parseMarkdownTable } from '@infra/shared'
import { useT } from '../i18n'

/**
 * Render một SUBSET markdown an toàn cho panel plugin → cây React element
 * (KHÔNG dùng dangerouslySetInnerHTML, KHÔNG thêm dependency).
 * Hỗ trợ: heading #/##/###, **đậm**, *nghiêng*, `code`, code block ```, danh sách "- ", link http(s).
 * Code block có nút 📋 copy (hiện khi hover) — tiện copy nguyên đoạn config/lệnh AI gợi ý.
 * Link chỉ nhận http/https (an toàn) — Electron mở bằng trình duyệt ngoài.
 * Link `cmd:` = nút hành động gọi ngược về plugin sở hữu panel: [nhãn](cmd:command.id?arg)
 * — chỉ hoạt động khi caller truyền onCommand (PluginPanelModal); nơi khác render text thường.
 */

type OnCommand = (commandId: string, arg?: string) => void
/** Nút "Chèn vào terminal" dưới khối lệnh shell — chỉ có khi nơi gọi truyền vào (Trợ lý AI). */
export interface CodeInsert {
  label: string
  title?: string
  disabled?: boolean
  onInsert: (code: string) => void
}

const SHELL_LANGS = ['', 'sh', 'bash', 'shell', 'zsh', 'console']

/** Khối code ``` kèm nút copy nổi góc trên-phải (hiện khi hover, đổi thành "Đã sao chép ✓" 1.5s). */
function CodeBlock({ code, lang, insert }: { code: string; lang: string; insert?: CodeInsert }) {
  const t = useT()
  const [copied, setCopied] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current)
    },
    []
  )
  const copy = (): void => {
    void navigator.clipboard.writeText(code)
    setCopied(true)
    if (timer.current) clearTimeout(timer.current)
    timer.current = setTimeout(() => setCopied(false), 1500)
  }
  return (
    <div className="group relative my-1">
      <pre className="overflow-x-auto rounded bg-hover p-2 font-mono text-[11px] text-content">
        <code>{code}</code>
      </pre>
      <button
        type="button"
        className={`absolute top-1 right-1 rounded border px-1.5 py-0.5 text-[10px] leading-none transition-opacity ${
          copied
            ? 'border-accent text-accent opacity-100'
            : 'border-edge-strong bg-elevated/90 text-subtle hover:text-content opacity-0 group-hover:opacity-100 focus-visible:opacity-100'
        }`}
        aria-label={t('md.copy')}
        title={copied ? t('md.copied') : t('md.copy')}
        onClick={copy}
      >
        {copied ? t('md.copied') : '📋'}
      </button>
      {insert && SHELL_LANGS.includes(lang) && code.trim() !== '' && (
        <div className="mt-1 flex justify-end">
          <button
            type="button"
            disabled={insert.disabled}
            title={insert.title}
            className="border-accent/50 text-accent hover:bg-accent-soft/40 rounded border px-2 py-0.5 text-[11px] leading-none disabled:cursor-not-allowed disabled:opacity-40"
            // khối `console` hay có dấu nhắc `$ ` đầu dòng — chèn vào terminal thì phải bỏ
            onClick={() => insert.onInsert((lang === 'console' ? code.replace(/^\$ /gm, '') : code).trim())}
          >
            ↵ {insert.label}
          </button>
        </div>
      )}
    </div>
  )
}

const INLINE_RE = /\[([^\]]+)\]\(((?:https?:\/\/|cmd:)[^\s)]+)\)|\*\*([^*]+)\*\*|\*([^*]+)\*|`([^`]+)`/g

function renderRich(text: string, keyPrefix: string, onCommand?: OnCommand): ReactNode[] {
  const out: ReactNode[] = []
  let last = 0
  let i = 0
  let m: RegExpExecArray | null
  INLINE_RE.lastIndex = 0
  while ((m = INLINE_RE.exec(text)) !== null) {
    if (m.index > last) out.push(text.slice(last, m.index))
    const key = `${keyPrefix}-${i++}`
    if (m[1] && m[2]) {
      const label = m[1]
      const url = m[2]
      if (url.startsWith('cmd:')) {
        const rest = url.slice(4)
        const q = rest.indexOf('?')
        const commandId = q >= 0 ? rest.slice(0, q) : rest
        const arg = q >= 0 ? decodeURIComponent(rest.slice(q + 1)) : undefined
        out.push(
          onCommand ? (
            <button
              key={key}
              type="button"
              className="border-edge-strong bg-hover text-accent hover:border-accent inline-block cursor-pointer rounded border px-1.5 py-0.5 text-[11px] leading-none"
              onClick={() => onCommand(commandId, arg)}
            >
              {label}
            </button>
          ) : (
            label
          )
        )
      } else {
        out.push(
          <a key={key} href={url} target="_blank" rel="noreferrer" className="text-accent underline">
            {label}
          </a>
        )
      }
    } else if (m[3]) {
      out.push(<strong key={key}>{m[3]}</strong>)
    } else if (m[4]) {
      out.push(<em key={key}>{m[4]}</em>)
    } else if (m[5]) {
      out.push(
        <code key={key} className="rounded bg-hover px-1 py-0.5 font-mono text-[0.85em]">
          {m[5]}
        </code>
      )
    }
    last = m.index + m[0].length
  }
  if (last < text.length) out.push(text.slice(last))
  return out
}

const ORDERED_RE = /^\s*\d+[.)]\s+/
const BULLET_RE = /^\s*[-*]\s+/
const HEADING_RE = /^(#{1,6})\s+(.*)$/
const TABLE_RE = /^\s*\|/

function renderBlocks(md: string, onCommand?: OnCommand, insert?: CodeInsert): ReactNode[] {
  const lines = md.replace(/\r\n/g, '\n').split('\n')
  const blocks: ReactNode[] = []
  let i = 0
  let bi = 0
  while (i < lines.length) {
    const line = lines[i]!

    if (line.trimStart().startsWith('```')) {
      const lang = line.trim().slice(3).trim().toLowerCase()
      const code: string[] = []
      i++
      while (i < lines.length && !lines[i]!.trimStart().startsWith('```')) {
        code.push(lines[i]!)
        i++
      }
      i++ // bỏ fence đóng
      blocks.push(<CodeBlock key={bi++} code={code.join('\n')} lang={lang} insert={insert} />)
      continue
    }

    const h = HEADING_RE.exec(line)
    if (h) {
      const level = h[1]!.length
      const cls = level === 1 ? 'text-base font-semibold' : level === 2 ? 'text-sm font-semibold' : 'text-sm font-medium'
      blocks.push(
        <div key={bi} className={`mt-2 mb-1 text-content ${cls}`}>
          {renderRich(h[2]!, `h${bi++}`, onCommand)}
        </div>
      )
      i++
      continue
    }

    // Bảng markdown → <table> trong khung cuộn ngang riêng: bảng rộng hơn cột dock thì cuộn trong
    // khung của nó chứ không đẩy cả cuộc trò chuyện tràn ngang. Không đúng cú pháp GFM (thiếu dòng
    // ngăn) thì in nguyên văn dạng đơn cách.
    if (TABLE_RE.test(line)) {
      const rows: string[] = []
      while (i < lines.length && TABLE_RE.test(lines[i]!)) {
        rows.push(lines[i]!.trim())
        i++
      }
      const table = parseMarkdownTable(rows)
      if (!table) {
        blocks.push(
          <pre key={bi++} className="my-1 overflow-x-auto font-mono text-[11px] leading-snug text-content">
            {rows.join('\n')}
          </pre>
        )
        continue
      }
      const k = bi++
      const alignCls = (c: number): string =>
        table.align[c] === 'right' ? 'text-right' : table.align[c] === 'center' ? 'text-center' : 'text-left'
      blocks.push(
        <div key={k} className="border-edge my-1.5 max-w-full overflow-x-auto rounded border">
          <table className="w-full border-collapse text-xs text-content">
            <thead className="bg-hover">
              <tr>
                {table.header.map((h, c) => (
                  <th key={c} className={`border-edge border-b px-2 py-1 font-semibold whitespace-nowrap ${alignCls(c)}`}>
                    {renderRich(h, `t${k}h${c}`, onCommand)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {table.rows.map((r, ri) => (
                <tr key={ri} className="border-edge border-t first:border-t-0">
                  {r.map((cell, c) => (
                    <td key={c} className={`px-2 py-1 align-top ${alignCls(c)}`}>
                      {renderRich(cell, `t${k}r${ri}c${c}`, onCommand)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )
      continue
    }

    const ordered = ORDERED_RE.test(line)
    if (ordered || BULLET_RE.test(line)) {
      const re = ordered ? ORDERED_RE : BULLET_RE
      const start = ordered ? Number(/\d+/.exec(line)![0]) : 1
      const items: ReactNode[] = []
      while (i < lines.length && re.test(lines[i]!)) {
        const item = lines[i]!.replace(re, '')
        items.push(<li key={items.length}>{renderRich(item, `li${bi}-${items.length}`, onCommand)}</li>)
        i++
      }
      blocks.push(
        ordered ? (
          <ol key={bi++} start={start} className="my-1 list-decimal pl-5 text-sm text-content">
            {items}
          </ol>
        ) : (
          <ul key={bi++} className="my-1 list-disc pl-5 text-sm text-content">
            {items}
          </ul>
        )
      )
      continue
    }

    if (line.trim() === '') {
      i++
      continue
    }

    const para: string[] = []
    while (
      i < lines.length &&
      lines[i]!.trim() !== '' &&
      !lines[i]!.trimStart().startsWith('```') &&
      !HEADING_RE.test(lines[i]!) &&
      !BULLET_RE.test(lines[i]!) &&
      !ORDERED_RE.test(lines[i]!) &&
      !TABLE_RE.test(lines[i]!)
    ) {
      para.push(lines[i]!)
      i++
    }
    blocks.push(
      <p key={bi} className="my-1 text-sm leading-relaxed text-content">
        {renderRich(para.join(' '), `p${bi++}`, onCommand)}
      </p>
    )
  }
  return blocks
}

export function MiniMarkdown({ source, onCommand, insert }: { source: string; onCommand?: OnCommand; insert?: CodeInsert }) {
  return <div className="break-words">{renderBlocks(source, onCommand, insert)}</div>
}
