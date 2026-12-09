import { describe, expect, it } from 'vitest'
import { TRAY_NOTICE_CLOSE, TRAY_NOTICE_OPEN, escapeHtml, trayNoticeHtml, trayStrings, type TrayNoticeInput } from '@infra/shared'

const PNG = 'data:image/png;base64,iVBORw0KGgo='

function input(over: Partial<TrayNoticeInput> = {}): TrayNoticeInput {
  const s = trayStrings('vi')
  return {
    theme: 'neon',
    lang: 'vi',
    appName: 'Infra Companion',
    iconDataUrl: PNG,
    title: s.hiddenTitle,
    body: s.hiddenBody,
    labels: { pin: s.noticePin, unpin: s.noticeUnpin, close: s.noticeClose, open: s.noticeOpen },
    autoCloseMs: 9000,
    ...over
  }
}

describe('escapeHtml', () => {
  it('escape đủ 5 ký tự', () => {
    expect(escapeHtml(`<a href="x" title='y'>&</a>`)).toBe('&lt;a href=&quot;x&quot; title=&#39;y&#39;&gt;&amp;&lt;/a&gt;')
  })
})

describe('trayNoticeHtml', () => {
  it('có tiêu đề, nội dung, tên app và icon app', () => {
    const html = trayNoticeHtml(input())
    expect(html).toContain('Infra Companion vẫn đang chạy')
    expect(html).toContain('<span class="app">Infra Companion</span>')
    expect(html).toContain(`<img src="${PNG}"`)
  })

  it('chữ trong HTML được escape, chữ trong <script> không đóng được thẻ script', () => {
    const html = trayNoticeHtml(input({ title: '<b>x</b>', labels: { pin: '</script><script>alert(1)</script>', unpin: 'u', close: 'c', open: 'o' } }))
    expect(html).toContain('&lt;b&gt;x&lt;/b&gt;')
    expect(html).not.toContain('<b>x</b>')
    // đúng 1 cặp thẻ script: nhãn lạ không mở thêm được thẻ nào
    expect(html.match(/<script>/g)).toHaveLength(1)
    expect(html.match(/<\/script>/g)).toHaveLength(1)
  })

  it('icon không phải data URL ảnh thì bỏ, không chèn vào src', () => {
    for (const bad of ['javascript:alert(1)', 'https://example.com/x.png', 'data:text/html;base64,PGI+', `${PNG}" onerror="x`]) {
      const html = trayNoticeHtml(input({ iconDataUrl: bad }))
      expect(html).not.toContain('<img')
    }
  })

  it('CSP chặn mọi nguồn ngoài: không tải được gì từ mạng', () => {
    expect(trayNoticeHtml(input())).toContain(`default-src 'none'; img-src data:`)
  })

  it('báo về main bằng hai tín hiệu title, thời gian tự đóng có sàn 1 giây', () => {
    const html = trayNoticeHtml(input({ autoCloseMs: 10 }))
    expect(html).toContain(JSON.stringify(TRAY_NOTICE_OPEN))
    expect(html).toContain(JSON.stringify(TRAY_NOTICE_CLOSE))
    expect(html).toContain('animation: shrink 1000ms')
  })

  it('theme lạ rơi về dark; neon mới có sóng', () => {
    expect(trayNoticeHtml(input({ theme: 'neon' }))).toMatch(/\.wave \{[^}]*opacity: 1;/)
    expect(trayNoticeHtml(input({ theme: 'light' }))).toMatch(/\.wave \{[^}]*opacity: 0;/)
    expect(trayNoticeHtml(input({ theme: 'bogus' as never }))).toContain('#0e121b')
  })

  it('cả 3 ngôn ngữ có đủ chuỗi cho popup', () => {
    for (const lang of ['vi', 'en', 'ja'] as const) {
      const s = trayStrings(lang)
      for (const v of [s.hiddenTitle, s.hiddenBody, s.noticePin, s.noticeUnpin, s.noticeClose, s.noticeOpen]) expect(v.length).toBeGreaterThan(0)
    }
  })
})
