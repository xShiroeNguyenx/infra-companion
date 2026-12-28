import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import type { PluginV2Permission } from '@infra/shared'
import { useT, type I18nKey } from '../../i18n'
import { usePluginsV2Store } from '../../stores/pluginsV2'
import { PERMISSION_META } from './PluginDialogs'

/**
 * Tab "SDK & Phát triển" của Plugin Center: hướng dẫn 5 bước (bấm bước nào thì bên phải hiện cây thư
 * mục / code / ghi chú của bước đó), thẻ tài nguyên và bảng tính năng.
 *
 * Mọi nội dung phải ĐÚNG với SDK thật (packages/plugin-sdk: README, template/my-plugin, infra-plugin.d.ts,
 * publish/infra-publish.mjs). Mẫu code chép từ template / README và đã kiểm bằng tsc với
 * infra-plugin.d.ts: sửa SDK thì sửa cả ở đây. Đường dẫn GitHub bên dưới phải có trong nhánh main.
 */

const REPO = 'https://github.com/xShiroeNguyenx/infra-companion'
const SDK_TREE = `${REPO}/tree/main/packages/plugin-sdk`
const SDK_README = `${REPO}/blob/main/packages/plugin-sdk/README.md`
/** Neo theo tiêu đề của README (cùng neo với mục lục ở đầu file đó). */
const readme = (anchor: string): string => `${SDK_README}#${anchor}`
const TEMPLATE_URL = `${SDK_TREE}/template/my-plugin`
const EXAMPLES_URL = `${SDK_TREE}/examples`
const PUBLISH_URL = `${REPO}/blob/main/packages/plugin-sdk/publish/infra-publish.mjs`
/** Mũi tên 'mở ngoài' ép kiểu chữ (U+FE0E): thiếu nó, Windows vẽ ↗ thành emoji ô vuông xanh trong nút. */
const EXT = '\u2197\uFE0E'

type CodeLang = 'json' | 'js' | 'html' | 'css' | 'sh'
interface CodeFile {
  /** Tên hiện trên thẻ của khung code (tên file, hoặc nhãn kiểu `terminal`). */
  name: string
  /** Ghi chú sau tên, qua i18n (vd "ví dụ đầy đủ"). */
  suffix?: I18nKey
  lang: CodeLang
  code: string
}

// ── Mẫu code (không dịch: là code) ──────────────────────────────────────────

/** Nguyên văn packages/plugin-sdk/template/my-plugin/manifest.json. */
const TEMPLATE_MANIFEST = `{
  "apiVersion": 2,
  "id": "my-plugin",
  "name": "My plugin",
  "version": "0.1.0",
  "description": "What it does, in one or two sentences. Users read this before they install it.",
  "author": "Your name",
  "category": "tools",
  "tags": ["Starter"],
  "icon": "🧩",
  "permissions": [],
  "contributes": {
    "tabs": [{ "id": "main", "title": "My plugin", "entry": "index.html" }],
    "commands": [{ "id": "my-plugin.hello", "title": "My plugin: say hello" }]
  }
}`

/** Ví dụ manifest đầy đủ của README (mục manifest.json). */
const FULL_MANIFEST = `{
  "apiVersion": 2,
  "id": "disk-report",
  "name": "Disk report",
  "version": "1.0.0",
  "description": "Which folders fill the disk, per host.",
  "author": "Your name",
  "category": "tools",
  "tags": ["Disk", "Report"],
  "icon": "icon.svg",
  "engines": { "infra": ">=0.13.0" },
  "permissions": ["hosts.exec"],
  "background": "background.html",
  "contributes": {
    "tabs": [{ "id": "main", "title": "Disk report", "titles": { "vi": "Báo cáo ổ đĩa" }, "entry": "index.html" }],
    "commands": [{ "id": "disk-report.scan", "title": "Disk report: scan the current host" }],
    "scripts": [{ "id": "du-top", "file": "scripts/du-top.sh", "interpreter": "sh", "description": "Lists the largest folders (read-only du)." }]
  }
}`

/** index.html của template, rút gọn phần thân trang. */
const TEMPLATE_INDEX = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <title>My plugin</title>
    <link rel="stylesheet" href="style.css" />
  </head>
  <body>
    <main class="page">…</main>

    <!-- The app's CSP allows only .js files from this package: no inline <script>, no CDN. -->
    <script src="infra-plugin.js"></script>
    <script src="main.js"></script>
  </body>
</html>`

const SAMPLE_MAIN = `/// <reference path="./infra-plugin.d.ts" />
'use strict'

const t = infra.i18n({
  en: { check: 'Check uptime', pick: 'Which host?', up: 'Up: {text}' },
  vi: { check: 'Xem uptime', pick: 'Chọn host nào?', up: 'Uptime: {text}' }
})
const $ = (id) => document.getElementById(id)

// Permission hosts.exec: the user picks the host in the app's picker
async function checkUptime() {
  const host = await infra.hosts.pick({ title: t('pick') })
  if (!host) return // cancelled
  const res = await infra.hosts.exec(host.id, 'uptime')
  await infra.ui.notify(t('up', { text: res.stdout.join(' ') }), 'success')
  // Private storage, encrypted in the app's vault
  await infra.storage.set('lastHost', host.id)
}

function render() {
  $('check').textContent = t('check')
}

$('check').addEventListener('click', () => {
  checkUptime().catch((err) => infra.ui.notify(err.message, 'error'))
})
infra.on('locale.changed', render)
render()`

const SAMPLE_CSS = `/* The SDK sets --infra-* on <html> and keeps them in sync with the app's theme */
body {
  background: var(--infra-app);
  color: var(--infra-content);
  font-family: var(--infra-font);
}
.card {
  border: 1px solid var(--infra-edge);
  background: var(--infra-panel);
}
button.primary {
  background: var(--infra-accent);
  color: #fff;
}`

const SAMPLE_DEBUG = `// Every infra.* call returns a Promise. When the app refuses, err.code says why.
$('copy').addEventListener('click', async () => {
  try {
    await infra.ui.copy($('result').textContent) // needs focus: call it from a click
  } catch (err) {
    // 'needs-consent' | 'not-declared' | 'blocked' | 'denied' | 'needs-focus' | 'vault-locked' | …
    console.warn(err.code, err.message) // F12 when the app runs from source (pnpm dev)
    infra.ui.notify(err.message, 'error')
  }
})`

const PUBLISH_PUBLIC = `# once: keys + where your files will be served
# (an existing public repo with at least one commit)
node infra-publish.mjs init --name "Your name" --dist-repo you/plugins-dist

# once: copy the key folder to a drive outside any git repo after every change
node infra-publish.mjs backup --dir /path/to/backup-drive

# each release: pack a BUILT plugin folder and re-sign the catalog
node infra-publish.mjs pack dist/my-plugin --access public

# the link people paste into Plugin Center → Marketplace
node infra-publish.mjs link`

const PUBLISH_RESTRICTED = `# only people you choose can install it
node infra-publish.mjs pack dist/my-plugin --access restricted

# activation code: the user sends you the machine code shown in "Enter code"
node infra-publish.mjs license issue --name "Holder" --machine XXXX-XXXX-XXXX-XXXX --days 365
# upload the printed catalog FIRST, then send the IPL1.… code
node infra-publish.mjs license list
node infra-publish.mjs license revoke <license-id>

# optional: strangers get a "Buy" / "Get a code" button that opens your page
# with their machine code ({machine}) filled in and copied
node infra-publish.mjs contact --url "https://example.com/buy?machine={machine}&plugin={plugin}"
node infra-publish.mjs price my-plugin "49 USD / year"

# optional: people who can read your private repo sign in with GitHub
node infra-publish.mjs github --github-repo you/private-repo --github-client-id <id>`

// ── Dữ liệu của từng bước ───────────────────────────────────────────────────

interface TreeRow {
  /** Nhánh vẽ trước tên (`├─`, `└─`, `│  └─`), rỗng ở gốc. */
  branch: string
  name: string
  dir?: boolean
  note?: I18nKey
  /** Tuỳ chọn: chữ nhạt hơn. */
  optional?: boolean
}

const LAYOUT_TREE: TreeRow[] = [
  { branch: '', name: 'my-plugin/', dir: true, note: 'pv2.sdk.tree.folder' },
  { branch: '├─', name: 'manifest.json', note: 'pv2.sdk.tree.manifest' },
  { branch: '├─', name: 'index.html', note: 'pv2.sdk.tree.index' },
  { branch: '├─', name: 'main.js', note: 'pv2.sdk.tree.main' },
  { branch: '├─', name: 'style.css', note: 'pv2.sdk.tree.style' },
  { branch: '├─', name: 'infra-plugin.js', note: 'pv2.sdk.tree.sdk' },
  { branch: '├─', name: 'infra-plugin.d.ts', note: 'pv2.sdk.tree.dts' },
  { branch: '├─', name: 'icon.svg', note: 'pv2.sdk.tree.icon', optional: true },
  { branch: '├─', name: 'background.html', note: 'pv2.sdk.tree.background', optional: true },
  { branch: '└─', name: 'scripts/', dir: true, note: 'pv2.sdk.tree.scripts', optional: true },
  { branch: '   └─', name: 'du-top.sh', optional: true }
]

const PUBLISHER_TREE: TreeRow[] = [
  { branch: '', name: '~/.infra-publisher/', dir: true, note: 'pv2.sdk.tree.keysDir' },
  { branch: '├─', name: 'signing-key.pem', note: 'pv2.sdk.tree.signing' },
  { branch: '├─', name: 'master.key', note: 'pv2.sdk.tree.master' },
  { branch: '├─', name: 'content-keys/', dir: true, note: 'pv2.sdk.tree.contentKeys' },
  { branch: '└─', name: 'publisher.json', note: 'pv2.sdk.tree.publisherJson' }
]

const RELEASE_TREE: TreeRow[] = [
  { branch: '', name: 'release/', dir: true, note: 'pv2.sdk.tree.release' },
  { branch: '├─', name: 'my-plugin-0.1.0.ipkg', note: 'pv2.sdk.tree.ipkg' },
  { branch: '└─', name: 'catalog.json', note: 'pv2.sdk.tree.catalog' }
]

const MANIFEST_FIELDS: { field: string; note: I18nKey }[] = [
  { field: 'apiVersion', note: 'pv2.sdk.f.apiVersion' },
  { field: 'id', note: 'pv2.sdk.f.id' },
  { field: 'version', note: 'pv2.sdk.f.version' },
  { field: 'category', note: 'pv2.sdk.f.category' },
  { field: 'icon', note: 'pv2.sdk.f.icon' },
  { field: 'permissions', note: 'pv2.sdk.f.permissions' },
  { field: 'contributes.tabs', note: 'pv2.sdk.f.tabs' },
  { field: 'contributes.commands', note: 'pv2.sdk.f.commands' },
  { field: 'contributes.scripts', note: 'pv2.sdk.f.scripts' },
  { field: 'contributes.themes', note: 'pv2.sdk.f.themes' }
]

const PERMISSIONS: PluginV2Permission[] = ['hosts.exec', 'hosts.propose', 'db.query', 'ai', 'terminal.read', 'terminal.insert', 'theme']

const API_GROUPS: { name: string; note: I18nKey; perm: string | null }[] = [
  { name: 'infra.on · infra.i18n', note: 'pv2.sdk.api.events', perm: null },
  { name: 'infra.storage', note: 'pv2.sdk.api.storage', perm: null },
  { name: 'infra.ui · infra.files', note: 'pv2.sdk.api.ui', perm: null },
  { name: 'infra.hosts', note: 'pv2.sdk.api.hosts', perm: 'hosts.exec' },
  { name: 'infra.hosts.propose*', note: 'pv2.sdk.api.hostsPropose', perm: 'hosts.propose' },
  { name: 'infra.db', note: 'pv2.sdk.api.db', perm: 'db.query' },
  { name: 'infra.ai', note: 'pv2.sdk.api.ai', perm: 'ai' },
  { name: 'infra.terminal', note: 'pv2.sdk.api.terminal', perm: 'terminal.*' }
]

type StepId = 'layout' | 'manifest' | 'ui' | 'test' | 'publish'
interface StepDef {
  id: StepId
  title: I18nKey
  hint: I18nKey
  desc: I18nKey
  /** Neo trong README cho "Đọc thêm". */
  anchor: string
  files: CodeFile[]
}

const STEPS: StepDef[] = [
  {
    id: 'layout',
    title: 'pv2.sdk.s1.title',
    hint: 'pv2.sdk.s1.hint',
    desc: 'pv2.sdk.s1.desc',
    anchor: 'package-layout',
    files: [{ name: 'index.html', lang: 'html', code: TEMPLATE_INDEX }]
  },
  {
    id: 'manifest',
    title: 'pv2.sdk.s2.title',
    hint: 'pv2.sdk.s2.hint',
    desc: 'pv2.sdk.s2.desc',
    anchor: 'manifestjson',
    files: [
      { name: 'manifest.json', lang: 'json', code: TEMPLATE_MANIFEST },
      { name: 'manifest.json', suffix: 'pv2.sdk.fullExample', lang: 'json', code: FULL_MANIFEST }
    ]
  },
  {
    id: 'ui',
    title: 'pv2.sdk.s3.title',
    hint: 'pv2.sdk.s3.hint',
    desc: 'pv2.sdk.s3.desc',
    anchor: 'api-reference',
    files: [
      { name: 'main.js', lang: 'js', code: SAMPLE_MAIN },
      { name: 'style.css', lang: 'css', code: SAMPLE_CSS }
    ]
  },
  {
    id: 'test',
    title: 'pv2.sdk.s4.title',
    hint: 'pv2.sdk.s4.hint',
    desc: 'pv2.sdk.s4.desc',
    anchor: 'debugging',
    files: [{ name: 'main.js', lang: 'js', code: SAMPLE_DEBUG }]
  },
  {
    id: 'publish',
    title: 'pv2.sdk.s5.title',
    hint: 'pv2.sdk.s5.hint',
    desc: 'pv2.sdk.s5.desc',
    anchor: 'publishing',
    files: [
      { name: 'terminal · public', lang: 'sh', code: PUBLISH_PUBLIC },
      { name: 'terminal · restricted', lang: 'sh', code: PUBLISH_RESTRICTED }
    ]
  }
]

const FEATURES: I18nKey[] = [
  'pv2.sdk.feat.sandbox',
  'pv2.sdk.feat.theme',
  'pv2.sdk.feat.i18n',
  'pv2.sdk.feat.storage',
  'pv2.sdk.feat.hosts',
  'pv2.sdk.feat.ai',
  'pv2.sdk.feat.terminal',
  'pv2.sdk.feat.commands',
  'pv2.sdk.feat.files',
  'pv2.sdk.feat.types',
  'pv2.sdk.feat.publish'
]
const MISSING: I18nKey[] = ['pv2.sdk.no.network', 'pv2.sdk.no.storage', 'pv2.sdk.no.inline', 'pv2.sdk.no.nav', 'pv2.sdk.no.app']

const EXAMPLES: { id: string; note: I18nKey }[] = [
  { id: 'hello-world', note: 'pv2.sdk.ex.hello' },
  { id: 'output-highlighter', note: 'pv2.sdk.ex.highlighter' },
  { id: 'access-log-analyzer', note: 'pv2.sdk.ex.analyzer' }
]

// ── Trang ───────────────────────────────────────────────────────────────────

export function PluginSdkTab() {
  const [step, setStep] = useState(0)
  return (
    <div className="@container mx-auto max-w-6xl space-y-4 text-xs">
      <SdkHeader />
      {/* Rộng (≥ 64rem): bước dọc bên trái. Hẹp hơn: dải 5 bước nằm ngang ở trên, chi tiết dùng hết bề ngang */}
      <div className="grid items-start gap-4 @5xl:grid-cols-[15rem_minmax(0,1fr)]">
        <Stepper step={step} onStep={setStep} />
        <StepDetail key={STEPS[step].id} index={step} onStep={setStep} />
      </div>
      <Resources />
      <Features />
    </div>
  )
}

function SdkHeader() {
  const t = useT()
  return (
    <header className="ui-card border-edge bg-panel flex flex-wrap items-center gap-x-4 gap-y-3 rounded-xl border px-4 py-3">
      <div aria-hidden className="bg-accent/15 text-accent grid size-10 shrink-0 place-items-center rounded-lg font-mono text-sm font-bold">
        {'</>'}
      </div>
      <div className="min-w-0 flex-1 basis-72">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-content text-base font-semibold">{t('pv2.sdk.title')}</h2>
          <span className="ui-status px-2 py-0.5 text-[10px] font-medium" style={{ '--tone': 'var(--c-accent)' } as CSSProperties}>
            {t('pv2.sdk.apiChip')}
          </span>
        </div>
        <p className="text-muted mt-1 leading-relaxed">
          <Rich text={t('pv2.sdk.subtitle')} />
        </p>
      </div>
      <div className="flex flex-wrap gap-2">
        <LinkButton primary href={SDK_README} icon="📘" title={t('pv2.sdk.docsHint')}>
          {t('pv2.sdk.docs')}
        </LinkButton>
        <LinkButton href={EXAMPLES_URL} icon="🧪" title={t('pv2.sdk.opensGithub')}>
          {t('pv2.sdk.examplesGh')}
        </LinkButton>
        <LinkButton href={readme('api-reference')} icon="{ }" title={t('pv2.sdk.apiHint')}>
          {t('pv2.sdk.api')}
        </LinkButton>
      </div>
    </header>
  )
}

function Stepper({ step, onStep }: { step: number; onStep: (i: number) => void }) {
  const t = useT()
  return (
    <nav aria-label={t('pv2.sdk.quickTitle')} className="ui-card border-edge bg-panel rounded-xl border p-3">
      <h3 className="text-content mb-2 text-xs font-semibold">{t('pv2.sdk.quickTitle')}</h3>
      <ol className="grid grid-cols-1 gap-1.5 @xl:grid-cols-5 @5xl:grid-cols-1">
        {STEPS.map((s, i) => {
          const active = i === step
          return (
            <li key={s.id} className="min-w-0">
              <button
                type="button"
                aria-pressed={active}
                aria-current={active ? 'step' : undefined}
                onClick={() => onStep(i)}
                className={`ui-row flex w-full items-center gap-2.5 rounded-lg border px-2 py-2 text-left ${active ? 'border-accent bg-accent/10' : 'hover:bg-hover border-transparent'}`}
              >
                <span
                  aria-hidden
                  className={`grid size-6 shrink-0 place-items-center rounded-full text-[11px] font-semibold tabular-nums ${active ? 'bg-accent text-white' : 'bg-input text-muted'}`}
                >
                  {i + 1}
                </span>
                <span className="min-w-0">
                  <span className={`text-content block leading-snug @5xl:truncate ${active ? 'font-semibold' : ''}`}>{t(s.title)}</span>
                  <span className="text-subtle hidden truncate text-[10px] @5xl:block">{t(s.hint)}</span>
                </span>
              </button>
            </li>
          )
        })}
      </ol>
    </nav>
  )
}

function StepDetail({ index, onStep }: { index: number; onStep: (i: number) => void }) {
  const t = useT()
  const s = STEPS[index]
  return (
    <section aria-labelledby={`sdk-step-${s.id}`} className="ui-card border-edge bg-panel @container min-w-0 rounded-xl border p-4">
      <div className="flex flex-wrap items-start gap-3">
        <div className="min-w-0 flex-1 basis-56">
          <div className="text-accent text-[11px] font-medium">{t('pv2.sdk.stepOf', { n: index + 1, total: STEPS.length })}</div>
          <h3 id={`sdk-step-${s.id}`} className="text-content mt-0.5 text-sm font-semibold">
            {t(s.title)}
          </h3>
        </div>
        {s.id === 'publish' ? (
          <LinkButton href={PUBLISH_URL} icon="📦" title={t('pv2.sdk.opensGithub')}>
            infra-publish.mjs
          </LinkButton>
        ) : (
          <LinkButton primary href={TEMPLATE_URL} icon="⬇" title={t('pv2.sdk.getTemplateHint')}>
            {t('pv2.sdk.getTemplate')}
          </LinkButton>
        )}
      </div>
      <p className="text-muted mt-2 leading-relaxed">
        <Rich text={t(s.desc)} />
      </p>

      <div className="mt-3 grid gap-3 @2xl:grid-cols-[minmax(14rem,18rem)_minmax(0,1fr)]">
        <div className="min-w-0 space-y-3">
          <StepAside id={s.id} />
        </div>
        <CodeViewer files={s.files} />
      </div>

      <StepNotes id={s.id} />

      <div className="border-edge mt-4 flex flex-wrap items-center gap-2 border-t pt-3">
        <a href={readme(s.anchor)} target="_blank" rel="noreferrer" className="text-accent text-[11px] hover:underline" title={t('pv2.sdk.opensGithub')}>
          {t('pv2.sdk.readMore')} {EXT}
        </a>
        <div className="ml-auto flex gap-2">
          <button
            type="button"
            disabled={index === 0}
            onClick={() => onStep(index - 1)}
            className="ui-tbtn border-edge-strong text-muted hover:bg-hover rounded border px-2.5 py-1 text-[11px] disabled:opacity-40"
          >
            {t('pv2.sdk.prev')}
          </button>
          <button
            type="button"
            disabled={index === STEPS.length - 1}
            onClick={() => onStep(index + 1)}
            className="ui-tbtn border-edge-strong text-muted hover:bg-hover rounded border px-2.5 py-1 text-[11px] disabled:opacity-40"
          >
            {t('pv2.sdk.next')}
          </button>
        </div>
      </div>
    </section>
  )
}

/** Cột trái trong chi tiết của bước: cây thư mục, danh sách trường, nhóm API, việc cần làm. */
function StepAside({ id }: { id: StepId }) {
  const t = useT()
  const loading = usePluginsV2Store((s) => s.loading)
  switch (id) {
    case 'layout':
      return <FolderTree rows={LAYOUT_TREE} />
    case 'manifest':
      return (
        <>
          <AsideBox title={t('pv2.sdk.fieldsTitle')}>
            <ul className="space-y-1.5">
              {MANIFEST_FIELDS.map((f) => (
                <li key={f.field} className="leading-snug">
                  <code className="text-content font-mono text-[11px]">{f.field}</code>
                  <div className="text-subtle text-[11px]">
                    <Rich text={t(f.note)} />
                  </div>
                </li>
              ))}
            </ul>
          </AsideBox>
          <AsideBox title={t('pv2.sdk.permsTitle')}>
            <ul className="space-y-1.5">
              {PERMISSIONS.map((perm) => (
                <li key={perm} className="flex items-start gap-2">
                  <span aria-hidden>{PERMISSION_META[perm].icon}</span>
                  <div className="min-w-0">
                    <code className="text-content font-mono text-[11px]">{perm}</code>
                    <div className="text-subtle text-[11px]">{t(PERMISSION_META[perm].label)}</div>
                  </div>
                </li>
              ))}
            </ul>
            <p className="text-subtle border-edge mt-2 border-t pt-2 text-[11px] leading-relaxed">
              <Rich text={t('pv2.sdk.permsFree')} />
            </p>
          </AsideBox>
        </>
      )
    case 'ui':
      return (
        <AsideBox title={t('pv2.sdk.apiTitle')}>
          <ul className="space-y-2">
            {API_GROUPS.map((g) => (
              <li key={g.name} className="leading-snug">
                <div className="flex flex-wrap items-center gap-1.5">
                  <code className="text-content font-mono text-[11px]">{g.name}</code>
                  <span className={`rounded px-1.5 py-px font-mono text-[9px] ${g.perm ? 'bg-accent/15 text-accent' : 'bg-hover text-subtle'}`}>
                    {g.perm ?? t('pv2.sdk.noPerm')}
                  </span>
                </div>
                <div className="text-subtle text-[11px]">{t(g.note)}</div>
              </li>
            ))}
          </ul>
        </AsideBox>
      )
    case 'test':
      return (
        <>
          <AsideBox title={t('pv2.sdk.tryTitle')}>
            <ol className="space-y-2">
              <TodoItem n={1}>
                <Rich text={t('pv2.sdk.s4.do1')} />
                <button
                  type="button"
                  onClick={() => window.infra.pluginsV2.openFolder()}
                  className="ui-tbtn border-edge-strong text-muted hover:bg-hover mt-1 block rounded border px-2 py-0.5 text-[11px]"
                >
                  📂 {t('plugins.openFolder')}
                </button>
              </TodoItem>
              <TodoItem n={2}>
                <Rich text={t('pv2.sdk.s4.do2')} />
                <button
                  type="button"
                  disabled={loading}
                  onClick={() => void usePluginsV2Store.getState().rescan()}
                  className="ui-tbtn border-edge-strong text-muted hover:bg-hover mt-1 block rounded border px-2 py-0.5 text-[11px] disabled:opacity-50"
                >
                  ↻ {t('plugins.rescan')}
                </button>
              </TodoItem>
              <TodoItem n={3}>
                <Rich text={t('pv2.sdk.s4.do3')} />
              </TodoItem>
              <TodoItem n={4}>
                <Rich text={t('pv2.sdk.s4.do4')} />
              </TodoItem>
            </ol>
          </AsideBox>
          <AsideBox title={t('pv2.sdk.editTitle')}>
            <ul className="text-muted list-disc space-y-1 pl-4 text-[11px]">
              <li>
                <Rich text={t('pv2.sdk.s4.edit1')} />
              </li>
              <li>
                <Rich text={t('pv2.sdk.s4.edit2')} />
              </li>
            </ul>
          </AsideBox>
        </>
      )
    case 'publish':
      return (
        <>
          <FolderTree rows={PUBLISHER_TREE} />
          <FolderTree rows={RELEASE_TREE} />
          <AsideBox title={t('pv2.sdk.accessTitle')}>
            <ul className="space-y-1.5">
              <li>
                <code className="text-content font-mono text-[11px]">--access public</code>
                <div className="text-subtle text-[11px]">{t('pv2.sdk.access.public')}</div>
              </li>
              <li>
                <code className="text-content font-mono text-[11px]">--access restricted</code>
                <div className="text-subtle text-[11px]">{t('pv2.sdk.access.restricted')}</div>
              </li>
            </ul>
          </AsideBox>
        </>
      )
  }
}

const STEP_NOTES: Record<StepId, { tone: 'info' | 'warn'; key: I18nKey }[]> = {
  layout: [{ tone: 'info', key: 'pv2.sdk.s1.note' }],
  manifest: [{ tone: 'info', key: 'pv2.sdk.s2.note' }],
  ui: [{ tone: 'info', key: 'pv2.sdk.s3.note' }],
  test: [
    { tone: 'info', key: 'pv2.sdk.s4.debug' },
    { tone: 'warn', key: 'pv2.sdk.s4.warn' }
  ],
  publish: [
    { tone: 'warn', key: 'pv2.sdk.s5.warn' },
    { tone: 'info', key: 'pv2.sdk.s5.note' }
  ]
}

function StepNotes({ id }: { id: StepId }) {
  const t = useT()
  return (
    <div className="mt-3 space-y-2">
      {STEP_NOTES[id].map((n) => (
        <Note key={n.key} tone={n.tone}>
          <Rich text={t(n.key)} />
        </Note>
      ))}
    </div>
  )
}

// ── Khối tài nguyên + tính năng ─────────────────────────────────────────────

function Resources() {
  const t = useT()
  return (
    <section className="space-y-2">
      <h3 className="text-content text-xs font-semibold">{t('pv2.sdk.resTitle')}</h3>
      <div className="grid gap-3 @2xl:grid-cols-2 @5xl:grid-cols-4">
        <ResourceCard icon="🧱" title={t('pv2.sdk.res.template')} desc={t('pv2.sdk.res.templateDesc')} href={TEMPLATE_URL} path="template/my-plugin" />
        <ResourceCard icon="📘" title={t('pv2.sdk.res.guide')} desc={t('pv2.sdk.res.guideDesc')} href={SDK_README} path="README.md" />
        <div className="ui-card border-edge bg-panel flex flex-col gap-1.5 rounded-xl border p-3">
          <a href={EXAMPLES_URL} target="_blank" rel="noreferrer" className="group flex items-center gap-2" title={t('pv2.sdk.opensGithub')}>
            <span aria-hidden className="text-base">
              🧪
            </span>
            <span className="text-content group-hover:text-accent min-w-0 flex-1 truncate text-sm font-medium">{t('pv2.sdk.res.examples')}</span>
            <span aria-hidden className="text-subtle">
              {EXT}
            </span>
          </a>
          <ul className="space-y-1">
            {EXAMPLES.map((ex) => (
              <li key={ex.id}>
                <a href={`${EXAMPLES_URL}/${ex.id}`} target="_blank" rel="noreferrer" className="group block" title={t('pv2.sdk.opensGithub')}>
                  <code className="text-content group-hover:text-accent font-mono text-[11px]">{ex.id}</code>
                  <span className="text-subtle block text-[11px] leading-snug">{t(ex.note)}</span>
                </a>
              </li>
            ))}
          </ul>
        </div>
        <ResourceCard icon="📦" title={t('pv2.sdk.res.publish')} desc={t('pv2.sdk.res.publishDesc')} href={PUBLISH_URL} path="publish/infra-publish.mjs" />
      </div>
    </section>
  )
}

function ResourceCard({ icon, title, desc, href, path }: { icon: string; title: string; desc: string; href: string; path: string }) {
  const t = useT()
  return (
    <a href={href} target="_blank" rel="noreferrer" title={t('pv2.sdk.opensGithub')} className="ui-card border-edge bg-panel hover:border-accent group flex flex-col gap-1.5 rounded-xl border p-3">
      <span className="flex items-center gap-2">
        <span aria-hidden className="text-base">
          {icon}
        </span>
        <span className="text-content group-hover:text-accent min-w-0 flex-1 truncate text-sm font-medium">{title}</span>
        <span aria-hidden className="text-subtle">
          {EXT}
        </span>
      </span>
      <span className="text-muted text-[11px] leading-relaxed">
        <Rich text={desc} />
      </span>
      <code className="text-subtle mt-auto truncate font-mono text-[10px]">packages/plugin-sdk/{path}</code>
    </a>
  )
}

function Features() {
  const t = useT()
  return (
    <section className="ui-card border-edge bg-panel rounded-xl border p-4">
      <h3 className="text-content text-xs font-semibold">{t('pv2.sdk.featTitle')}</h3>
      <div className="mt-3 grid gap-4 @4xl:grid-cols-[minmax(0,1.7fr)_minmax(0,1fr)]">
        <ul className="grid content-start gap-x-6 gap-y-2 @2xl:grid-cols-2">
          {FEATURES.map((key) => (
            <li key={key} className="flex items-start gap-2 leading-snug">
              <span aria-hidden className="text-success shrink-0 font-bold">
                ✓
              </span>
              <span className="text-muted">
                <Rich text={t(key)} />
              </span>
            </li>
          ))}
        </ul>
        <div className="border-warning/40 bg-warning/5 rounded-lg border p-3">
          <h4 className="text-content mb-2 text-xs font-semibold">{t('pv2.sdk.noTitle')}</h4>
          <ul className="space-y-1.5">
            {MISSING.map((key) => (
              <li key={key} className="flex items-start gap-2 leading-snug">
                <span aria-hidden className="text-warning shrink-0 font-bold">
                  ✕
                </span>
                <span className="text-muted">
                  <Rich text={t(key)} />
                </span>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </section>
  )
}

// ── Mảnh dùng chung ─────────────────────────────────────────────────────────

/** Chuỗi i18n có đoạn trong dấu backtick: hiện đoạn đó thành code. */
function Rich({ text }: { text: string }) {
  const parts = text.split('`')
  return (
    <>
      {parts.map((part, i) =>
        i % 2 === 1 ? (
          <code key={i} className="bg-input text-content rounded px-1 py-px font-mono text-[0.92em] break-words">
            {part}
          </code>
        ) : (
          part
        )
      )}
    </>
  )
}

function LinkButton({ href, icon, title, primary, children }: { href: string; icon: string; title: string; primary?: boolean; children: ReactNode }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      title={title}
      className={`ui-btn inline-flex items-center gap-1.5 rounded px-3 py-1 text-xs font-medium whitespace-nowrap ${primary ? 'ui-btn-primary bg-accent hover:bg-accent-hover text-white' : 'ui-btn-default border-edge-strong text-muted hover:bg-hover border'}`}
    >
      <span aria-hidden className="font-mono">
        {icon}
      </span>
      {children}
      <span aria-hidden className="opacity-70">
        {EXT}
      </span>
    </a>
  )
}

function AsideBox({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="ui-well border-edge bg-input rounded-lg border p-3">
      <h4 className="text-subtle mb-2 text-[10px] font-semibold tracking-wide uppercase">{title}</h4>
      {children}
    </div>
  )
}

function TodoItem({ n, children }: { n: number; children: ReactNode }) {
  return (
    <li className="flex items-start gap-2">
      <span aria-hidden className="bg-accent/15 text-accent grid size-4 shrink-0 place-items-center rounded-full text-[10px] font-semibold tabular-nums">
        {n}
      </span>
      <div className="text-muted min-w-0 text-[11px] leading-snug">{children}</div>
    </li>
  )
}

function FolderTree({ rows }: { rows: TreeRow[] }) {
  const t = useT()
  return (
    <ul className="ui-well border-edge bg-input rounded-lg border p-3 font-mono text-[11px] leading-relaxed">
      {rows.map((row) => (
        <li key={row.name} className="flex items-baseline gap-1.5">
          {row.branch && (
            <span aria-hidden className="text-subtle shrink-0 whitespace-pre opacity-60">
              {row.branch}
            </span>
          )}
          <span aria-hidden className="shrink-0 font-sans text-[10px]">
            {row.dir ? '📁' : '📄'}
          </span>
          <span className={`shrink-0 ${row.optional ? 'text-subtle' : row.dir ? 'text-accent font-semibold' : 'text-content'}`}>{row.name}</span>
          {row.note && <span className="text-subtle ml-auto min-w-0 pl-2 text-right font-sans text-[10px] leading-snug">{t(row.note)}</span>}
        </li>
      ))}
    </ul>
  )
}

function Note({ tone, children }: { tone: 'info' | 'warn'; children: ReactNode }) {
  return (
    <div className={`flex gap-2 rounded-md border px-3 py-2 text-[11px] leading-relaxed ${tone === 'warn' ? 'border-warning/40 bg-warning/10' : 'border-accent/30 bg-accent/5'}`}>
      <span aria-hidden className={`shrink-0 ${tone === 'warn' ? 'text-warning' : 'text-accent'}`}>
        {tone === 'warn' ? '⚠' : 'ℹ'}
      </span>
      <div className="text-content min-w-0">{children}</div>
    </div>
  )
}

// ── Khung code ──────────────────────────────────────────────────────────────

type CopyState = 'idle' | 'done' | 'failed'

function CodeViewer({ files }: { files: CodeFile[] }) {
  const t = useT()
  const [active, setActive] = useState(0)
  const [copy, setCopy] = useState<CopyState>('idle')
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const file = files[Math.min(active, files.length - 1)]
  const lines = file.code.split('\n')

  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current)
    },
    []
  )

  const doCopy = (): void => {
    const settle = (state: CopyState): void => {
      setCopy(state)
      if (timer.current) clearTimeout(timer.current)
      timer.current = setTimeout(() => setCopy('idle'), 1800)
    }
    // writeText có thể bị từ chối (cửa sổ mất focus…): nói ra thay vì im lặng như đã chép
    void navigator.clipboard.writeText(file.code).then(
      () => settle('done'),
      () => settle('failed')
    )
  }

  return (
    <div className="ui-well border-edge bg-input flex min-w-0 flex-col self-start overflow-hidden rounded-lg border">
      <div className="border-edge flex items-center gap-2 border-b pr-1.5">
        <div role="tablist" className="flex min-w-0 flex-1 overflow-x-auto">
          {files.map((f, i) => (
            <button
              key={`${f.name}:${i}`}
              type="button"
              role="tab"
              aria-selected={i === active}
              onClick={() => {
                setActive(i)
                setCopy('idle')
              }}
              className={`-mb-px shrink-0 border-b-2 px-3 py-1.5 font-mono text-[11px] whitespace-nowrap ${i === active ? 'border-accent text-content bg-panel/60' : 'text-subtle hover:text-content border-transparent'}`}
            >
              {f.name}
              {f.suffix && <span className="text-subtle ml-1 font-sans">({t(f.suffix)})</span>}
            </button>
          ))}
        </div>
        <button
          type="button"
          onClick={doCopy}
          aria-live="polite"
          className={`ui-tbtn shrink-0 rounded border px-2 py-0.5 text-[11px] ${copy === 'failed' ? 'border-danger/50 text-danger' : copy === 'done' ? 'border-success/50 text-success' : 'border-edge-strong text-muted hover:bg-hover'}`}
        >
          {copy === 'done' ? `✓ ${t('pv2.sdk.copied')}` : copy === 'failed' ? t('pv2.sdk.copyFailed') : `⧉ ${t('pv2.sdk.copy')}`}
        </button>
      </div>
      <pre role="tabpanel" className="max-h-[34rem] overflow-auto py-2.5 font-mono text-[11px] leading-relaxed">
        <code className="block">
          {lines.map((line, i) => (
            <span key={i} className="flex">
              <span aria-hidden className="text-subtle w-9 shrink-0 pr-3 text-right tabular-nums opacity-60 select-none">
                {i + 1}
              </span>
              <span className="text-content min-w-0 flex-1 pr-3 whitespace-pre-wrap [overflow-wrap:anywhere]">{highlight(line, file.lang)}</span>
            </span>
          ))}
        </code>
      </pre>
    </div>
  )
}

/**
 * Tô màu tối giản theo dòng: chú thích, chuỗi, và một loại "từ khoá" tuỳ ngôn ngữ. Đủ để đọc mẫu ngắn,
 * không phải bộ phân tích cú pháp. Màu pha với màu chữ của theme nên đọc được ở cả nền tối lẫn sáng.
 */
const TOKEN_RE: Record<CodeLang, RegExp> = {
  js: /(?<c>\/\/.*$)|(?<s>'(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*")|(?<k>\b(?:const|async|function|await|return|if|try|catch)\b)/g,
  json: /(?<k>"(?:[^"\\]|\\.)*"(?=\s*:))|(?<s>"(?:[^"\\]|\\.)*")|(?<n>\b\d+\b)/g,
  css: /(?<c>\/\*.*?\*\/)|(?<k>--infra-[\w-]+)|(?<s>"[^"]*"|'[^']*')/g,
  html: /(?<c><!--.*?-->)|(?<k><\/?[a-z]+|\/?>)|(?<s>"[^"]*")/g,
  sh: /(?<c>^\s*#.*$)|(?<s>"[^"]*"|'[^']*')|(?<k>--[\w-]+)/g
}
const TOKEN_STYLE: Record<'c' | 's' | 'k' | 'n', CSSProperties> = {
  c: { color: 'var(--c-subtle)', fontStyle: 'italic' },
  s: { color: 'color-mix(in srgb, var(--tone-cyan) 62%, var(--c-content))' },
  k: { color: 'color-mix(in srgb, var(--c-accent) 72%, var(--c-content))' },
  n: { color: 'color-mix(in srgb, var(--tone-amber) 70%, var(--c-content))' }
}

function highlight(line: string, lang: CodeLang): ReactNode {
  if (!line) return null
  const re = new RegExp(TOKEN_RE[lang].source, 'g')
  const out: ReactNode[] = []
  let last = 0
  for (const m of line.matchAll(re)) {
    const groups = m.groups ?? {}
    const kind = (['c', 's', 'k', 'n'] as const).find((g) => groups[g] !== undefined)
    if (!kind || m.index === undefined) continue
    if (m.index > last) out.push(line.slice(last, m.index))
    out.push(
      <span key={m.index} style={TOKEN_STYLE[kind]}>
        {m[0]}
      </span>
    )
    last = m.index + m[0].length
  }
  if (last < line.length) out.push(line.slice(last))
  return out
}
