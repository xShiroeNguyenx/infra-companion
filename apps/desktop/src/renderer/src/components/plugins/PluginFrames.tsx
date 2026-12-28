import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { PluginCheckFrameDto, PluginV2Dto, PluginV2FrameCheck } from '@infra/shared'
import { useT, type I18nKey } from '../../i18n'
import { registerPluginFrame } from '../../lib/pluginBridge'
import { pluginRunnable, pluginText, usePluginsV2Store } from '../../stores/pluginsV2'
import { useSettingsStore } from '../../stores/settings'
import { useTabsStore, type AppTab } from '../../stores/tabs'
import { Button } from '../ui'
import { PluginIcon } from './PluginIcon'

type FailReason = Exclude<PluginV2FrameCheck, { ok: true }>['reason']

const FAIL_KEY: Record<FailReason, I18nKey> = {
  'not-found': 'pv2.frame.failNotFound',
  'same-process': 'pv2.frame.failSameProcess',
  leak: 'pv2.frame.failLeak',
  timeout: 'pv2.frame.failTimeout'
}

/** URL một file trong gói plugin. Đường dẫn đã được main chuẩn hoá lúc đọc manifest. */
export function pluginUrl(pluginId: string, file: string): string {
  return `infra-plugin://${pluginId}/${file.split('/').map(encodeURIComponent).join('/')}`
}

/**
 * Một iframe plugin. `sandbox="allow-scripts"` KHÔNG kèm `allow-same-origin`: origin rỗng, không chạm
 * được DOM / storage của app. Không bao giờ di chuyển nút này trong DOM: gắn lại iframe là tải lại trang.
 */
function PluginFrame({
  pluginId,
  entry,
  role,
  pluginTabId,
  title,
  hidden
}: {
  pluginId: string
  entry: string
  role: 'tab' | 'background'
  pluginTabId: string | null
  title: string
  hidden?: boolean
}) {
  const t = useT()
  const ref = useRef<HTMLIFrameElement | null>(null)
  const [failed, setFailed] = useState<FailReason | null>(null)
  const [attempt, setAttempt] = useState(0)

  useLayoutEffect(() => {
    const iframe = ref.current
    if (!iframe || failed) return
    return registerPluginFrame({ iframe, pluginId, role, pluginTabId, checkRunId: null, onFail: setFailed })
  }, [pluginId, role, pluginTabId, failed, attempt])

  if (failed) {
    if (role === 'background') return null
    return (
      <div className="flex h-full items-center justify-center p-6">
        <div className="border-danger/40 bg-danger/10 max-w-lg rounded-lg border p-4 text-sm">
          <div className="text-danger mb-1 font-medium">{t('pv2.frame.failTitle')}</div>
          <div className="text-muted mb-3 text-xs">{t(FAIL_KEY[failed])}</div>
          <Button
            className="!px-3 !py-1 !text-xs"
            onClick={() => {
              setFailed(null)
              setAttempt((n) => n + 1)
            }}
          >
            ↻ {t('pv2.frame.retry')}
          </Button>
        </div>
      </div>
    )
  }

  return (
    <iframe
      key={attempt}
      ref={ref}
      title={title}
      src={pluginUrl(pluginId, entry)}
      sandbox="allow-scripts"
      // Không cho plugin xin quyền trình duyệt nào (camera, vị trí, clipboard đọc…)
      allow=""
      referrerPolicy="no-referrer"
      className={`h-full w-full border-0 bg-transparent ${hidden ? 'hidden' : ''}`}
    />
  )
}

const tabSeq = (tab: AppTab): number => Number(tab.id.replace(/\D/g, '')) || 0

/**
 * Lớp chứa iframe của các TAB plugin, đặt cạnh `tabs.map` trong App (cùng khung `relative`).
 *
 * Vì sao không vẽ trong `tabs.map`: kéo đổi chỗ tab làm React di chuyển nút DOM, mà iframe bị di
 * chuyển là tải lại trang (mất lượt quét đang chạy). Ở đây thứ tự là thứ tự TẠO tab, không bao giờ
 * đổi; tab không active chỉ bị ẩn bằng CSS nên plugin vẫn chạy tiếp ở nền.
 */
export function PluginTabsLayer({ activeId }: { activeId: string | null }) {
  const tabs = useTabsStore((s) => s.tabs)
  const plugins = usePluginsV2Store((s) => s.overview?.plugins)
  const pluginTabs = tabs.filter((tab) => tab.kind === 'plugin').sort((a, b) => tabSeq(a) - tabSeq(b))
  return (
    <>
      {pluginTabs.map((tab) => (
        <PluginTabView key={tab.id} tab={tab} active={tab.id === activeId} plugin={plugins?.find((p) => p.id === tab.pluginId)} />
      ))}
    </>
  )
}

function PluginTabView({ tab, active, plugin }: { tab: AppTab; active: boolean; plugin: PluginV2Dto | undefined }) {
  const t = useT()
  const lang = useSettingsStore((s) => s.language)
  const page = plugin?.tabs.find((p) => p.id === tab.pluginTabId)
  const ready = plugin && page && pluginRunnable(plugin)
  return (
    <div className={`bg-app absolute inset-0 flex flex-col ${active ? '' : 'hidden'}`}>
      <div className="border-edge bg-panel flex shrink-0 items-center gap-2 border-b px-4 py-2">
        {plugin && <PluginIcon plugin={plugin} icon={page?.icon ?? null} size={18} />}
        <span className="text-content truncate text-sm font-medium">{page ? pluginText(page, lang) : (tab.pluginId ?? '')}</span>
        {plugin && (
          <span className="text-subtle truncate text-[11px]">
            {plugin.name} · v{plugin.version}
            {plugin.author ? ` · ${plugin.author}` : ''}
          </span>
        )}
        <button
          type="button"
          className="text-subtle hover:text-content ml-auto shrink-0 text-[11px]"
          onClick={() => useTabsStore.getState().openToolTab('plugins')}
          title={t('pv2.center.title')}
        >
          🛍️ {t('pv2.center.short')}
        </button>
      </div>
      <div className="relative min-h-0 flex-1">
        {ready ? (
          <PluginFrame
            // Plugin cập nhật (đổi version / sửa manifest) → nạp lại trang mới
            key={`${plugin.version}:${plugin.modifiedAt}`}
            pluginId={plugin.id}
            entry={page.entry}
            role="tab"
            pluginTabId={page.id}
            title={pluginText(page, lang)}
          />
        ) : (
          <div className="text-subtle flex h-full items-center justify-center text-xs">{t('pv2.frame.loading')}</div>
        )}
      </div>
    </div>
  )
}

/**
 * Trang nền của plugin đang bật (iframe ẩn, sống suốt lúc plugin chạy): nhận lệnh palette, theo dõi
 * terminal. Đặt một lần ở gốc App, sắp theo id để thứ tự không đổi khi danh sách đổi.
 */
export function PluginBackgroundLayer() {
  const plugins = usePluginsV2Store((s) => s.overview?.plugins)
  const list = (plugins ?? []).filter((p) => p.background && pluginRunnable(p)).sort((a, b) => (a.id < b.id ? -1 : 1))
  if (list.length === 0) return null
  return (
    <div aria-hidden className="pointer-events-none fixed size-0 overflow-hidden">
      {list.map((p) => (
        <PluginFrame
          key={`${p.id}:${p.version}:${p.modifiedAt}`}
          pluginId={p.id}
          entry={p.background!}
          role="background"
          pluginTabId={null}
          title={p.name}
          hidden
        />
      ))}
    </div>
  )
}

/**
 * Iframe ẩn của các lượt kiểm tra định kỳ đang chạy (docs/plugin-checks.md). Main ra lệnh dựng và gỡ; mỗi
 * lượt một iframe mới. Đặt ở gốc App, cùng chỗ với trang nền.
 */
export function PluginChecksLayer() {
  const [frames, setFrames] = useState<PluginCheckFrameDto[]>([])
  useEffect(() => {
    // Chỉ nối vào cuối: đổi thứ tự là React di chuyển iframe, mà iframe bị di chuyển thì tải lại trang
    const add = (list: PluginCheckFrameDto[]): void =>
      setFrames((cur) => [...cur, ...list.filter((f) => !cur.some((c) => c.runId === f.runId))])
    const offOpen = window.infra.pluginChecks.onFrameOpen((f) => add([f]))
    const offClose = window.infra.pluginChecks.onFrameClose((runId) => setFrames((cur) => cur.filter((f) => f.runId !== runId)))
    // Lượt bắt đầu trước khi trang này kịp nghe
    void window.infra.pluginChecks.frames().then(add)
    return () => {
      offOpen()
      offClose()
    }
  }, [])
  if (frames.length === 0) return null
  return (
    <div aria-hidden className="pointer-events-none fixed size-0 overflow-hidden">
      {frames.map((f) => (
        <PluginCheckFrame key={f.runId} frame={f} />
      ))}
    </div>
  )
}

function PluginCheckFrame({ frame }: { frame: PluginCheckFrameDto }) {
  const ref = useRef<HTMLIFrameElement | null>(null)
  const { runId, pluginId, entry } = frame
  useLayoutEffect(() => {
    const iframe = ref.current
    if (!iframe) return
    return registerPluginFrame({ iframe, pluginId, role: 'check', pluginTabId: null, checkRunId: runId, onFail: () => window.infra.pluginChecks.frameLost(runId) })
  }, [pluginId, runId])
  return (
    <iframe
      ref={ref}
      title={pluginId}
      // `run` để main nhận ra đúng iframe này lúc kiểm cách ly
      src={`${pluginUrl(pluginId, entry)}?run=${encodeURIComponent(runId)}`}
      sandbox="allow-scripts"
      allow=""
      referrerPolicy="no-referrer"
      className="hidden h-full w-full border-0"
    />
  )
}
