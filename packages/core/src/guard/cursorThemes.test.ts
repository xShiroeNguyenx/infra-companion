import { describe, expect, test } from 'vitest'
import {
  CURSOR_ROLES,
  CURSOR_THEME_SIZE,
  CURSOR_THEMES,
  cursorThemeCss,
  cursorThemeImage,
  cursorThemeVars,
  migrateCursorSelection,
  safeCursorColor
} from '@infra/shared'

const decode = (uri: string): string => decodeURIComponent(uri.replace(/^data:image\/svg\+xml,/, ''))

describe('cursorThemes', () => {
  test('mọi bộ × mọi vai: SVG đủ thẻ, cỡ ≤ 128px (Chromium bỏ ảnh lớn hơn), điểm nhấn trong ảnh', () => {
    expect(CURSOR_THEME_SIZE).toBeLessThanOrEqual(128)
    for (const theme of CURSOR_THEMES) {
      for (const role of CURSOR_ROLES) {
        const svg = decode(cursorThemeImage(theme, role, '#8b5cf6'))
        expect(svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg"')).toBe(true)
        expect(svg.endsWith('</svg>')).toBe(true)
        expect(svg).toContain(`width="${CURSOR_THEME_SIZE}"`)
        // Không dùng phần tử dễ bị engine xử lý khác khi SVG là ảnh con trỏ
        expect(svg).not.toMatch(/<use|<filter|<image|<script|href=/)
        const css = cursorThemeCss(theme, role, '#8b5cf6')
        const m = /\) (\d+) (\d+), ([a-z-]+)$/.exec(css)
        expect(m).not.toBeNull()
        const [x, y] = [Number(m![1]), Number(m![2])]
        expect(x).toBeGreaterThanOrEqual(0)
        expect(y).toBeGreaterThanOrEqual(0)
        expect(x).toBeLessThan(CURSOR_THEME_SIZE)
        expect(y).toBeLessThan(CURSOR_THEME_SIZE)
        expect(m![3]).toBe(role.css)
      }
    }
  })

  test('chuỗi `#` của màu được encode — nếu không URI bị cắt đôi', () => {
    const css = cursorThemeCss(CURSOR_THEMES[1]!, CURSOR_ROLES[0]!, '#123456')
    expect(css).not.toContain('#')
  })

  test('màu nhấn lạ không lọt vào SVG', () => {
    expect(safeCursorColor('#a855f7')).toBe('#a855f7')
    expect(safeCursorColor(' rgb(1, 2, 3) ')).toBe('rgb(1, 2, 3)')
    expect(safeCursorColor('red"/><script>')).toBe('#8b5cf6')
    const svg = decode(cursorThemeImage(CURSOR_THEMES[0]!, CURSOR_ROLES[0]!, '"><x'))
    expect(svg).not.toContain('<x')
  })

  test('bộ Aurora đổi theo màu nhấn', () => {
    const svg = decode(cursorThemeImage(CURSOR_THEMES.find((t) => t.id === 'aurora')!, CURSOR_ROLES[0]!, '#ff0088'))
    expect(svg).toContain('#ff0088')
  })

  test('biến CSS đủ cho mọi vai; id lạ → null', () => {
    const vars = cursorThemeVars('cyberBlue', '#000')!
    expect(Object.keys(vars)).toHaveLength(CURSOR_ROLES.length)
    expect(vars['--cur-text']).toMatch(/, text$/)
    expect(cursorThemeVars('nope', '#000')).toBeNull()
  })

  test('chuyển lựa chọn cũ', () => {
    expect(migrateCursorSelection('system')).toBe('system')
    expect(migrateCursorSelection('custom:abc')).toBe('custom:abc')
    expect(migrateCursorSelection('theme:holo')).toBe('theme:holo')
    expect(migrateCursorSelection('theme:gone')).toBe('theme:aurora')
    expect(migrateCursorSelection('arrowAccent')).toBe('theme:aurora')
    expect(migrateCursorSelection('heart')).toBe('theme:aurora')
    expect(migrateCursorSelection('crosshair')).toBe('system')
  })
})
