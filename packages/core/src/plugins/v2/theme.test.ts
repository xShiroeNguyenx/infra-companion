import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterAll, describe, expect, test } from 'vitest'
import {
  TERMINAL_PALETTE_KEYS,
  appViewOf,
  mergeTerminalPalette,
  parseThemeRef,
  pluginThemeProblem,
  themeDisplayName,
  themeRef,
  usablePluginThemes,
  type PluginV2Dto
} from '@infra/shared'
import { PACKAGE_FILE_NAME } from './container'
import { discoverPluginsV2, type DiscoveredPluginV2 } from './discover'
import { PLUGIN_CATEGORIES, PLUGIN_PERMISSIONS, validateManifestV2 } from './manifest'
import { applyConsent, buildConsentRequest, consentToken, pluginV2Dto } from './overview'
import { consentStatus, grantConsent } from './permissions'
import { parsePluginsState, serializePluginsState, setPluginConsent, syncDiscovered, emptyPluginsState } from './state'
import { appMayLoadPluginFile, isThemeAssetAllowed, pluginIconPaths, themeDigest, themeScopeDir, themeScopeFiles, THEME_STYLE_MAX_BYTES } from './theme'

/**
 * Theme plugin cho giao diện app (docs/PLUGIN-V2.md, mục "Theme"). CSS tự do, nên mọi thứ chặn nằm ở
 * các hàm test ở đây: manifest, phạm vi file trang app được nạp, digest ghim file, đồng ý lại khi file
 * đổi, và các hàm dùng chung với renderer (`@infra/shared`).
 */

const roots: string[] = []
function newDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'infra-theme-'))
  roots.push(dir)
  return dir
}
afterAll(() => {
  for (const r of roots) rmSync(r, { recursive: true, force: true })
})

function write(root: string, rel: string, content: string | Buffer): void {
  const full = join(root, ...rel.split('/'))
  mkdirSync(dirname(full), { recursive: true })
  writeFileSync(full, content)
}

const THEME = { id: 'paper', name: 'Paper', base: 'light', style: 'theme/paper.css' }

function themeManifest(over: Record<string, unknown> = {}, contributes: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    apiVersion: 2,
    id: 'paper-theme',
    name: 'Paper theme',
    version: '1.0.0',
    category: 'appearance',
    permissions: ['theme'],
    contributes: { themes: [THEME], ...contributes },
    ...over
  }
}

function errorsOf(raw: unknown, dir = 'paper-theme'): string[] {
  const res = validateManifestV2(raw, dir)
  return res.ok ? [] : res.errors
}

describe('manifest — contributes.themes', () => {
  test('plugin chỉ có theme (không tab, không trang nền) là hợp lệ; danh mục "appearance"', () => {
    const res = validateManifestV2(themeManifest(), 'paper-theme')
    expect(res.ok).toBe(true)
    if (!res.ok) return
    expect(res.manifest.category).toBe('appearance')
    expect(res.manifest.contributes.themes).toEqual([{ id: 'paper', name: 'Paper', names: {}, base: 'light', style: 'theme/paper.css', preview: null, terminal: null }])
  })

  test('quyền và danh mục mới nối vào CUỐI danh sách (app cũ coi danh mục lạ là "other")', () => {
    expect(PLUGIN_PERMISSIONS[PLUGIN_PERMISSIONS.length - 1]).toBe('theme')
    expect(PLUGIN_CATEGORIES[PLUGIN_CATEGORIES.length - 1]).toBe('appearance')
  })

  test('đủ trường: tên theo ngôn ngữ, ảnh xem trước, bảng màu terminal 3 dạng hex', () => {
    const res = validateManifestV2(
      themeManifest({}, {
        themes: [
          {
            ...THEME,
            names: { en: 'Paper', ja: '紙' },
            preview: 'theme/preview.webp',
            terminal: { background: '#f3ead8', foreground: '#222', cursor: '#b8322aff', brightWhite: '#FFFFFF' }
          }
        ]
      }),
      'paper-theme'
    )
    expect(res.ok).toBe(true)
    if (!res.ok) return
    expect(res.manifest.contributes.themes[0]).toMatchObject({
      names: { en: 'Paper', ja: '紙' },
      preview: 'theme/preview.webp',
      terminal: { background: '#f3ead8', foreground: '#222', cursor: '#b8322aff', brightWhite: '#FFFFFF' }
    })
  })

  test('theme cần quyền "theme", và quyền "theme" cần ít nhất một theme', () => {
    expect(errorsOf(themeManifest({ permissions: [] }))).toContain('contributes.themes cần quyền "theme"')
    expect(
      errorsOf({ ...themeManifest(), contributes: { tabs: [{ id: 'main', title: 'X', entry: 'index.html' }] } })
    ).toContain('quyền "theme" cần ít nhất một theme trong contributes.themes')
  })

  test('lệnh vẫn cần tab hoặc trang nền (theme không nhận được lệnh)', () => {
    const errors = errorsOf(themeManifest({}, { commands: [{ id: 'paper-theme.go', title: 'Go' }] }))
    expect(errors).toContain('lệnh cần tab hoặc trang nền để nhận')
  })

  test('không có gì cả → lỗi nói đủ các lựa chọn', () => {
    expect(errorsOf({ ...themeManifest({ permissions: [] }), contributes: {} })).toContain(
      'plugin cần ít nhất một tab (contributes.tabs), trang nền (background), theme (contributes.themes) hoặc phép kiểm (contributes.checks)'
    )
  })

  test('tối đa 4 theme, mảng rỗng cũng là lỗi', () => {
    const five = Array.from({ length: 5 }, (_, i) => ({ ...THEME, id: `t${i}` }))
    expect(errorsOf(themeManifest({}, { themes: five }))).toContain('contributes.themes phải là mảng 1–4 theme')
    expect(errorsOf(themeManifest({}, { themes: [] }))).toContain('contributes.themes phải là mảng 1–4 theme')
  })

  test('từng trường sai đều bị bắt', () => {
    const bad = (t: Record<string, unknown>): string[] => errorsOf(themeManifest({}, { themes: [{ ...THEME, ...t }] }))
    expect(bad({ id: 'Paper' })).toContain('contributes.themes[0].id phải là kebab-case, tối đa 40 ký tự')
    expect(bad({ id: 'a'.repeat(41) })).toContain('contributes.themes[0].id phải là kebab-case, tối đa 40 ký tự')
    expect(bad({ name: 'x'.repeat(41) })).toContain('contributes.themes[0].name phải là chuỗi không rỗng, tối đa 40 ký tự')
    expect(bad({ names: { en: 'y'.repeat(41) } })).toContain('contributes.themes[0].names.en phải là chuỗi không rỗng, tối đa 40 ký tự')
    expect(bad({ base: 'sepia' })).toContain('contributes.themes[0].base phải là "dark", "light" hoặc "neon"')
    expect(bad({ style: 'theme/paper.js' })).toContain('contributes.themes[0].style phải là file .css trong gói')
    expect(bad({ style: '../paper.css' })).toContain('contributes.themes[0].style phải là file .css trong gói')
    expect(bad({ preview: 'theme/preview.gif' })).toContain('contributes.themes[0].preview phải là ảnh .png/.webp/.jpg/.svg trong gói')
  })

  test('id theme trùng', () => {
    expect(errorsOf(themeManifest({}, { themes: [THEME, { ...THEME, name: 'Again' }] }))).toContain('contributes.themes[1].id trùng: "paper"')
  })

  test('bảng màu terminal: khoá lạ (gõ sai) và màu không phải hex đều là lỗi', () => {
    const bad = (terminal: unknown): string[] => errorsOf(themeManifest({}, { themes: [{ ...THEME, terminal }] }))
    expect(bad({ backgroud: '#fff' })[0]).toMatch(/khoá "backgroud" không có/)
    for (const color of ['red', '#ff', '#fffff', 'rgb(0,0,0)', '#ggg', '#fff ', 7]) {
      expect(bad({ red: color })).toContain('contributes.themes[0].terminal.red phải là màu hex #rgb, #rrggbb hoặc #rrggbbaa')
    }
    expect(bad('dark')).toContain('contributes.themes[0].terminal phải là object màu')
  })

  test('mọi khoá bảng màu đều là khoá của xterm ITheme', () => {
    expect(TERMINAL_PALETTE_KEYS).toContain('selectionBackground')
    expect(TERMINAL_PALETTE_KEYS).toHaveLength(21)
  })
})

describe('@infra/shared — ref, bảng màu, tên, data-view', () => {
  test('themeRef / parseThemeRef khứ hồi; dạng sai → null', () => {
    expect(parseThemeRef(themeRef('paper-theme', 'paper'))).toEqual({ pluginId: 'paper-theme', themeId: 'paper' })
    for (const raw of [null, 1, '', 'paper', 'a/b/c', 'Paper/x', 'a/B', '../x/y', 'a /b', `${'a'.repeat(65)}/b`, `a/${'b'.repeat(41)}`]) {
      expect(parseThemeRef(raw)).toBeNull()
    }
  })

  test('mergeTerminalPalette: theme thắng theo từng khoá, thiếu thì giữ của theme gốc, giá trị sai bị bỏ', () => {
    const base = { background: '#000000', foreground: '#ffffff', red: '#ff0000', scrollbarSliderBackground: 'rgba(0,0,0,0.2)' }
    const merged = mergeTerminalPalette(base, { background: '#f3ead8', red: 'url(x)' as string, cyan: '#0ff' })
    expect(merged).toEqual({ background: '#f3ead8', foreground: '#ffffff', red: '#ff0000', cyan: '#0ff', scrollbarSliderBackground: 'rgba(0,0,0,0.2)' })
    expect(mergeTerminalPalette(base, null)).toBe(base)
    // khoá lạ đi qua IPC không lọt vào
    expect(mergeTerminalPalette(base, { evil: '#fff' } as never)).toEqual(base)
  })

  test('tên theme theo ngôn ngữ, rơi về tên gốc', () => {
    expect(themeDisplayName({ name: 'Paper', names: { ja: '紙' } }, 'ja')).toBe('紙')
    expect(themeDisplayName({ name: 'Paper', names: { ja: '紙' } }, 'en')).toBe('Paper')
  })

  test('appViewOf: home / terminal / sftp / plugin / tool', () => {
    expect(appViewOf(null)).toBe('home')
    expect(appViewOf({ kind: 'terminal' })).toBe('terminal')
    expect(appViewOf({ kind: 'sftp' })).toBe('sftp')
    expect(appViewOf({ kind: 'vnc' })).toBe('vnc')
    expect(appViewOf({ kind: 'plugin', pluginId: 'disk-report' })).toBe('plugin:disk-report')
    expect(appViewOf({ kind: 'features' })).toBe('tool:features')
    expect(appViewOf({ kind: 'plugins' })).toBe('tool:plugins')
  })
})

function dto(over: Partial<PluginV2Dto> = {}): PluginV2Dto {
  return {
    id: 'paper-theme',
    name: 'Paper theme',
    version: '1.0.0',
    description: null,
    author: null,
    category: 'appearance',
    checks: [],
    tags: [],
    icon: null,
    permissions: ['theme'],
    tabs: [],
    commands: [],
    hasBackground: false,
    background: null,
    themes: [{ id: 'paper', name: 'Paper', names: {}, base: 'light', style: 'theme/paper.css', preview: null, terminal: null }],
    scriptCount: 0,
    enabled: true,
    favorite: false,
    installedAt: 0,
    updatedAt: 0,
    modifiedAt: 0,
    consent: 'ok',
    consentChanges: null,
    grantedHosts: 0,
    compatible: true,
    minAppVersion: null,
    origin: null,
    ...over
  }
}

describe('pluginThemeProblem — theme dùng được chưa, nếu chưa thì vì sao', () => {
  const origin = (status: NonNullable<PluginV2Dto['origin']>['status']): PluginV2Dto['origin'] => ({
    sourceId: 'abcdefabcdef',
    sourceName: 'Example',
    restricted: true,
    via: 'license',
    status,
    update: null
  })

  test('đủ điều kiện → null, và có trong danh sách theme dùng được', () => {
    expect(pluginThemeProblem([dto()], 'paper-theme/paper')).toBeNull()
    expect(usablePluginThemes([dto()]).map((x) => x.ref)).toEqual(['paper-theme/paper'])
  })

  test('mỗi lý do một mã, theo thứ tự việc người dùng làm được trước', () => {
    expect(pluginThemeProblem([dto()], 'nope/paper')).toBe('missing')
    expect(pluginThemeProblem([dto()], 'paper-theme/other')).toBe('missing')
    expect(pluginThemeProblem([dto()], 'garbage')).toBe('missing')
    expect(pluginThemeProblem([dto({ compatible: false, enabled: false })], 'paper-theme/paper')).toBe('incompatible')
    expect(pluginThemeProblem([dto({ enabled: false, consent: 'never' })], 'paper-theme/paper')).toBe('disabled')
    expect(pluginThemeProblem([dto({ consent: 'changed' })], 'paper-theme/paper')).toBe('needs-consent')
    expect(pluginThemeProblem([dto({ permissions: [] })], 'paper-theme/paper')).toBe('no-permission')
    expect(pluginThemeProblem([dto({ origin: origin('vault-locked') })], 'paper-theme/paper')).toBe('vault-locked')
    expect(pluginThemeProblem([dto({ origin: origin('revoked') })], 'paper-theme/paper')).toBe('locked')
    expect(pluginThemeProblem([dto({ origin: origin('ok') })], 'paper-theme/paper')).toBeNull()
    expect(usablePluginThemes([dto({ enabled: false })])).toEqual([])
  })
})

describe('phạm vi file theme (trang app chỉ nạp được những file này)', () => {
  const theme = { style: 'theme/paper.css', preview: 'shots/preview.png' }

  test('thư mục phạm vi = thư mục của file style', () => {
    expect(themeScopeDir('theme/paper.css')).toBe('theme/')
    expect(themeScopeDir('a/b/c.css')).toBe('a/b/')
    expect(themeScopeDir('paper.css')).toBe('')
  })

  test('CSS / font / ảnh trong thư mục (kể cả thư mục con), cộng ảnh xem trước', () => {
    for (const ok of ['theme/paper.css', 'theme/extra.css', 'theme/fonts/brush.woff2', 'theme/img/seal.svg', 'theme/img/a.png', 'theme/a.webp', 'theme/a.jpg', 'shots/preview.png']) {
      expect(isThemeAssetAllowed(theme, ok), ok).toBe(true)
    }
  })

  test('ngoài thư mục, script, HTML, file lạ, đường dẫn chưa chuẩn hoá → không', () => {
    for (const no of ['index.html', 'app.js', 'theme/app.js', 'theme/page.html', 'theme/data.json', 'other/x.css', 'shots/other.png', 'theme/../x.css', 'theme//x.css', '/theme/x.css', 'theme/.hidden.css', 'themes/x.css']) {
      expect(isThemeAssetAllowed(theme, no), no).toBe(false)
    }
  })

  test('style ở gốc gói → phạm vi là cả gói, nhưng vẫn chỉ CSS / font / ảnh', () => {
    const root = { style: 'paper.css', preview: null }
    expect(isThemeAssetAllowed(root, 'deep/x.woff2')).toBe(true)
    expect(isThemeAssetAllowed(root, 'index.html')).toBe(false)
    expect(isThemeAssetAllowed(root, 'scripts/du.sh')).toBe(false)
  })

  test('themeScopeFiles lọc + sắp xếp + bỏ trùng', () => {
    expect(themeScopeFiles(theme, ['theme/b.png', 'index.html', 'theme/paper.css', 'theme/b.png', 'shots/preview.png', 'app.js'])).toEqual([
      'shots/preview.png',
      'theme/b.png',
      'theme/paper.css'
    ])
  })

  test('digest: đổi nội dung, thêm hay bớt file đều đổi dấu; thứ tự đầu vào không ảnh hưởng', () => {
    const a = { path: 'theme/paper.css', size: 1, sha256: 'a'.repeat(64) }
    const b = { path: 'theme/seal.svg', size: 1, sha256: 'b'.repeat(64) }
    const d = themeDigest([a, b])
    expect(themeDigest([b, a])).toBe(d)
    expect(themeDigest([a, { ...b, sha256: 'c'.repeat(64) }])).not.toBe(d)
    expect(themeDigest([a])).not.toBe(d)
    expect(themeDigest([a, b, { path: 'theme/new.png', size: 1, sha256: 'd'.repeat(64) }])).not.toBe(d)
    expect(themeDigest([a, { ...b, path: 'theme/seal2.svg' }])).not.toBe(d)
  })
})

describe('appMayLoadPluginFile — rào cho trang app ở session', () => {
  const res = validateManifestV2(
    themeManifest(
      { icon: 'icon.svg', permissions: ['theme'] },
      {
        tabs: [{ id: 'main', title: 'X', entry: 'index.html', icon: 'tab.png' }],
        themes: [
          { ...THEME, preview: 'theme/preview.png' },
          { id: 'ink', name: 'Ink', base: 'dark', style: 'ink/ink.css', preview: 'ink/preview.png' }
        ]
      }
    ),
    'paper-theme'
  )
  if (!res.ok) throw new Error(res.errors.join('; '))
  const manifest = res.manifest
  const pinned = ['theme/paper.css', 'theme/fonts/brush.woff2', 'theme/seal.svg', 'theme/preview.png']
  const req = (resourceType: string, path: string, over: { themesUsable?: boolean; activeThemeId?: string | null; activeThemeFiles?: string[] } = {}): boolean =>
    appMayLoadPluginFile({ resourceType, path, manifest, themesUsable: true, activeThemeId: 'paper', activeThemeFiles: pinned, ...over })

  test('icon plugin + icon tab luôn được (Plugin Center hiện cả plugin đang tắt)', () => {
    expect(pluginIconPaths(manifest)).toEqual(['icon.svg', 'tab.png'])
    expect(req('image', 'icon.svg', { themesUsable: false, activeThemeId: null })).toBe(true)
    expect(req('image', 'tab.png', { themesUsable: false, activeThemeId: null })).toBe(true)
    // icon không phải stylesheet
    expect(req('stylesheet', 'icon.svg', { activeThemeId: null })).toBe(false)
  })

  test('file theme đang dùng: CSS, font, ảnh trong thư mục, đã ghim', () => {
    expect(req('stylesheet', 'theme/paper.css')).toBe(true)
    expect(req('font', 'theme/fonts/brush.woff2')).toBe(true)
    expect(req('image', 'theme/seal.svg')).toBe(true)
    // SVG dùng làm tài liệu tham chiếu (filter: url(x.svg#f)) đi kiểu "other"
    expect(req('other', 'theme/seal.svg')).toBe(true)
  })

  test('file trong thư mục nhưng CHƯA ghim (chép vào sau lần quét) → không', () => {
    expect(req('stylesheet', 'theme/late.css')).toBe(false)
  })

  test('plugin tắt / chưa đồng ý / theme khác đang dùng / không theme nào → không', () => {
    expect(req('stylesheet', 'theme/paper.css', { themesUsable: false })).toBe(false)
    expect(req('stylesheet', 'theme/paper.css', { activeThemeId: 'ink' })).toBe(false)
    expect(req('stylesheet', 'theme/paper.css', { activeThemeId: null })).toBe(false)
    expect(req('stylesheet', 'theme/paper.css', { activeThemeId: 'gone' })).toBe(false)
  })

  test('ảnh xem trước của mọi theme khi theme dùng được (thẻ trong Cài đặt), không thì không', () => {
    expect(req('image', 'ink/preview.png', { activeThemeId: null })).toBe(true)
    expect(req('image', 'ink/preview.png', { activeThemeId: null, themesUsable: false })).toBe(false)
  })

  test('ngoài thư mục theme, script / fetch / media / khung, đường dẫn lạ → không', () => {
    expect(req('stylesheet', 'index.css')).toBe(false)
    expect(req('image', 'ink/ink.css')).toBe(false)
    expect(req('script', 'theme/paper.css')).toBe(false)
    expect(req('xhr', 'theme/paper.css')).toBe(false)
    expect(req('media', 'theme/seal.svg')).toBe(false)
    expect(req('mainFrame', 'theme/paper.css')).toBe(false)
    expect(req('stylesheet', 'theme/../index.css')).toBe(false)
    expect(req('stylesheet', 'theme//paper.css')).toBe(false)
  })
})

describe('đồng ý: ghim digest theme như digest script', () => {
  const manifest = { permissions: ['theme' as const] }
  const themes = { paper: 'a'.repeat(64) }

  test('cho phép rồi → ok; theme đổi file → phải duyệt lại; theme mới → phải duyệt lại', () => {
    const consent = grantConsent({ version: '1.0.0', permissions: ['theme'] }, {}, null, themes)
    expect(consent.themes).toEqual(themes)
    expect(consentStatus(manifest, {}, consent, themes)).toEqual({ state: 'ok' })
    expect(consentStatus(manifest, {}, consent, { paper: 'b'.repeat(64) })).toMatchObject({ state: 'changed', changedThemes: ['paper'], addedThemes: [] })
    expect(consentStatus(manifest, {}, consent, { ...themes, ink: 'c'.repeat(64) })).toMatchObject({ state: 'changed', changedThemes: [], addedThemes: ['ink'] })
  })

  test('bớt theme → không cần hỏi', () => {
    const consent = grantConsent({ version: '1.0.0', permissions: ['theme'] }, {}, null, { ...themes, ink: 'c'.repeat(64) })
    expect(consentStatus(manifest, {}, consent, themes)).toEqual({ state: 'ok' })
  })

  test('bản đồng ý cũ (trước khi có theme) + bản cập nhật thêm theme → phải duyệt lại', () => {
    const old = { version: '1.0.0', permissions: ['theme' as const], scripts: {}, hosts: [] }
    expect(consentStatus(manifest, {}, old, themes)).toMatchObject({ state: 'changed', addedThemes: ['paper'] })
  })

  test('plugin không có theme: bản đồng ý không có trường themes (giữ nguyên dạng cũ)', () => {
    expect('themes' in grantConsent({ version: '1.0.0', permissions: [] }, {}, null)).toBe(false)
  })

  test('state-v2.json giữ digest theme qua ghi / đọc, bỏ giá trị hỏng', () => {
    let s = syncDiscovered(emptyPluginsState(), [{ id: 'paper-theme', name: 'Paper theme', version: '1.0.0' }], 1)
    s = setPluginConsent(s, 'paper-theme', grantConsent({ version: '1.0.0', permissions: ['theme'] }, {}, null, themes), 'Paper theme', 2)
    expect(parsePluginsState(serializePluginsState(s)).plugins['paper-theme']!.consent!.themes).toEqual(themes)
    const raw = JSON.stringify({
      version: 1,
      plugins: { 'paper-theme': { consent: { permissions: ['theme'], scripts: {}, hosts: [], themes: { paper: 'zz', ok: 'b'.repeat(64), 'Bad/Id': 'c'.repeat(64) } } } }
    })
    expect(parsePluginsState(raw).plugins['paper-theme']!.consent!.themes).toEqual({ ok: 'b'.repeat(64) })
  })
})

describe('quét thư mục: digest theme, file cần có, trần', () => {
  const CSS = ':root[data-theme-plugin="paper-theme/paper"] { --c-app: #f3ead8; }\n'

  function plugin(root: string, over: Record<string, unknown> = {}, contributes: Record<string, unknown> = {}): void {
    write(root, 'paper-theme/manifest.json', JSON.stringify(themeManifest(over, contributes)))
  }

  test('theme hợp lệ: ghim mọi file trong thư mục style (kể cả thư mục con), bỏ file ngoài phạm vi', () => {
    const root = newDir()
    plugin(root, {}, { themes: [{ ...THEME, preview: 'preview.png' }] })
    write(root, 'paper-theme/theme/paper.css', CSS)
    write(root, 'paper-theme/theme/fonts/brush.woff2', Buffer.from([1, 2, 3]))
    write(root, 'paper-theme/theme/seal.svg', '<svg/>')
    write(root, 'paper-theme/theme/notes.txt', 'không phải file theme')
    write(root, 'paper-theme/theme/.hidden.css', 'body{}')
    write(root, 'paper-theme/preview.png', Buffer.from([9]))
    write(root, 'paper-theme/other.css', 'body{}')
    const scan = discoverPluginsV2(root)
    expect(scan.invalid).toEqual([])
    const d = scan.valid[0]!
    expect(d.themeFiles.paper!.map((f) => f.path)).toEqual(['preview.png', 'theme/fonts/brush.woff2', 'theme/paper.css', 'theme/seal.svg'])
    expect(d.themeDigests.paper).toBe(themeDigest(d.themeFiles.paper!))
  })

  test('đổi một byte ảnh / CSS → digest khác (đồng ý cũ thành "changed")', () => {
    const root = newDir()
    plugin(root)
    write(root, 'paper-theme/theme/paper.css', CSS)
    write(root, 'paper-theme/theme/seal.svg', '<svg/>')
    const first = discoverPluginsV2(root).valid[0]!.themeDigests.paper
    write(root, 'paper-theme/theme/seal.svg', '<svg><!-- --></svg>')
    const second = discoverPluginsV2(root).valid[0]!.themeDigests.paper
    expect(second).not.toBe(first)
    write(root, 'paper-theme/theme/paper.css', CSS + 'body{}')
    expect(discoverPluginsV2(root).valid[0]!.themeDigests.paper).not.toBe(second)
  })

  test('thiếu file style hay ảnh xem trước → plugin hỏng, nói rõ file nào', () => {
    const root = newDir()
    plugin(root, {}, { themes: [{ ...THEME, preview: 'theme/preview.webp' }] })
    write(root, 'paper-theme/theme/other.css', CSS)
    const scan = discoverPluginsV2(root)
    expect(scan.valid).toEqual([])
    expect(scan.invalid[0]!.errors).toEqual(['thiếu file "theme/paper.css" trong gói', 'thiếu file "theme/preview.webp" trong gói'])
  })

  test('CSS quá trần (người dùng phải đọc được nó trong hộp đồng ý) → plugin hỏng', () => {
    const root = newDir()
    plugin(root)
    write(root, 'paper-theme/theme/paper.css', CSS)
    write(root, 'paper-theme/theme/huge.css', 'a'.repeat(THEME_STYLE_MAX_BYTES + 1))
    expect(discoverPluginsV2(root).invalid[0]!.errors[0]).toMatch(/CSS "theme\/huge.css" lớn quá/)
  })

  test('quá nhiều file trong phạm vi → plugin hỏng thay vì ghim thiếu', () => {
    const root = newDir()
    plugin(root)
    write(root, 'paper-theme/theme/paper.css', CSS)
    for (let i = 0; i < 70; i++) write(root, `paper-theme/theme/img/${String(i).padStart(2, '0')}.png`, Buffer.from([i]))
    expect(discoverPluginsV2(root).invalid[0]!.errors[0]).toMatch(/quá 64 file/)
  })
})

describe('hộp đồng ý + DTO', () => {
  function scanned(): DiscoveredPluginV2 {
    const root = newDir()
    write(root, 'paper-theme/manifest.json', JSON.stringify(themeManifest({}, { themes: [{ ...THEME, terminal: { background: '#f3ead8' } }] })))
    write(root, 'paper-theme/theme/paper.css', '@import "extra.css";\n')
    write(root, 'paper-theme/theme/extra.css', 'body { color: red }\n')
    write(root, 'paper-theme/theme/seal.svg', '<svg/>')
    const d = discoverPluginsV2(root).valid[0]
    if (!d) throw new Error('scan')
    return d
  }

  test('hộp đồng ý hiện TOÀN BỘ CSS (file style lên đầu) + tên các file khác', () => {
    const d = scanned()
    const req = buildConsentRequest(d, null, (f) => (f === 'theme/paper.css' ? '@import "extra.css";\n' : 'body { color: red }\n'))
    expect(req.permissions).toEqual(['theme'])
    expect(req.themes).toEqual([
      {
        id: 'paper',
        name: 'Paper',
        base: 'light',
        style: 'theme/paper.css',
        css: [
          { path: 'theme/paper.css', source: '@import "extra.css";\n' },
          { path: 'theme/extra.css', source: 'body { color: red }\n' }
        ],
        assets: ['theme/seal.svg'],
        added: true,
        changed: false
      }
    ])
    expect(req.token).toBe(consentToken(d.manifest, d.scriptDigests, d.themeDigests))
  })

  test('đọc CSS lỗi → ném (main không cho duyệt thứ người dùng không thấy)', () => {
    expect(() =>
      buildConsentRequest(scanned(), null, () => {
        throw new Error('vault-locked')
      })
    ).toThrow('vault-locked')
  })

  test('dấu đồng ý gồm digest theme: CSS đổi lúc hộp đang mở → stale', () => {
    const d = scanned()
    const token = consentToken(d.manifest, d.scriptDigests, d.themeDigests)
    expect(consentToken(d.manifest, d.scriptDigests, { paper: 'f'.repeat(64) })).not.toBe(token)
    const changed = { ...d, themeDigests: { paper: 'f'.repeat(64) } }
    expect(applyConsent(changed, null, token)).toEqual({ ok: false, error: 'stale' })
    const ok = applyConsent(d, null, token)
    expect(ok.ok && ok.consent.themes).toEqual(d.themeDigests)
  })

  test('DTO mang theme (bản sao, không chung object với manifest) và chi tiết theme đổi', () => {
    const d = scanned()
    const granted = applyConsent(d, null, consentToken(d.manifest, d.scriptDigests, d.themeDigests))
    if (!granted.ok) throw new Error('stale')
    let s = syncDiscovered(emptyPluginsState(), [{ id: 'paper-theme', name: 'Paper theme', version: '1.0.0' }], 1)
    s = setPluginConsent(s, 'paper-theme', granted.consent, 'Paper theme', 2)
    const fresh = pluginV2Dto(d, s.plugins['paper-theme'], '0.15.0')
    expect(fresh.consent).toBe('ok')
    expect(fresh.themes).toEqual([{ id: 'paper', name: 'Paper', names: {}, base: 'light', style: 'theme/paper.css', preview: null, terminal: { background: '#f3ead8' } }])
    fresh.themes[0]!.terminal!.background = '#000'
    expect(d.manifest.contributes.themes[0]!.terminal!.background).toBe('#f3ead8')
    const updated = pluginV2Dto({ ...d, themeDigests: { paper: 'f'.repeat(64) } }, s.plugins['paper-theme'], '0.15.0')
    expect(updated.consent).toBe('changed')
    expect(updated.consentChanges).toEqual({ addedPermissions: [], changedScripts: [], addedScripts: [], changedThemes: ['paper'], addedThemes: [] })
  })
})

describe('gói mã hoá: digest theme lấy từ header trùng với digest tính trên thư mục thường', () => {
  test('đóng gói bằng công cụ phát hành rồi quét lại', async () => {
    const SDK_DIR = resolve(__dirname, '../../../../plugin-sdk')
    const tool = (await import(pathToFileURL(join(SDK_DIR, 'publish', 'infra-publish.mjs')).href)) as {
      initPublisher(dir: string, opts: Record<string, unknown>): unknown
      packPlugin(pub: unknown, dir: string, opts?: Record<string, unknown>): { id: string; file: string }
    }
    const work = newDir()
    const src = join(work, 'src', 'paper-theme')
    write(join(work, 'src'), 'paper-theme/manifest.json', JSON.stringify(themeManifest({}, { themes: [{ ...THEME, preview: 'theme/preview.png' }] }), null, 2))
    write(join(work, 'src'), 'paper-theme/theme/paper.css', ':root{}')
    write(join(work, 'src'), 'paper-theme/theme/preview.png', Buffer.from([1, 2]))
    write(join(work, 'src'), 'paper-theme/theme/fonts/a.woff2', Buffer.from([3]))
    const plain = discoverPluginsV2(join(work, 'src'))
    expect(plain.invalid).toEqual([])

    const pub = tool.initPublisher(join(work, 'keys'), { name: 'Example Publisher', distRepo: 'example/plugins-dist' })
    const packed = tool.packPlugin(pub, src, { out: join(work, 'out'), access: 'restricted' })
    const dir = join(work, 'installed', 'paper-theme')
    mkdirSync(dir, { recursive: true })
    copyFileSync(packed.file, join(dir, PACKAGE_FILE_NAME))
    copyFileSync(join(src, 'manifest.json'), join(dir, 'manifest.json'))
    const enc = discoverPluginsV2(join(work, 'installed'))
    expect(enc.invalid).toEqual([])
    expect(enc.valid[0]!.encrypted).toBe(true)
    expect(enc.valid[0]!.themeDigests).toEqual(plain.valid[0]!.themeDigests)
    expect(enc.valid[0]!.themeFiles.paper!.map((f) => f.path)).toEqual(['theme/fonts/a.woff2', 'theme/paper.css', 'theme/preview.png'])
  })
})
