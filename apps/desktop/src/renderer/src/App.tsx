import { useEffect, useRef, useState } from 'react'
import { Sidebar } from './components/Sidebar'
import { NavRail } from './components/NavRail'
import { ActivityBar } from './components/workbench/ActivityBar'
import { SidePanel } from './components/workbench/SidePanel'
import { WorkbenchBrand } from './components/workbench/WorkbenchBrand'
import { RAIL_BG } from './components/navStyle'
import { WORKBENCH_BOTTOM_TABS_META } from './features/workbench/workbench'
import { StatusBar } from './components/StatusBar'
import { TabsBar } from './components/TabsBar'
import { PromptsHost } from './components/PromptsHost'
import { VaultGate } from './components/VaultGate'
import { MODAL_LAYER_ID } from './components/ui'
import { CommandPalette, type Command } from './components/CommandPalette'
import { CommandHistoryPalette } from './components/CommandHistoryPalette'
import { TunnelsModal } from './components/TunnelsModal'
import { KeysModal } from './components/KeysModal'
import { NetToolboxModal } from './components/NetToolboxModal'
import { MonitorModal } from './components/MonitorModal'
import { MonitorDock } from './components/MonitorDock'
import { BottomPanel } from './components/workbench/BottomPanel'
import { NotificationsModal } from './components/NotificationsModal'
import { ClientImportModal } from './components/ClientImportModal'
import { RunbooksModal } from './components/RunbooksModal'
import { JobsModal } from './components/JobsModal'
import { SecurityAuditModal } from './components/SecurityAuditModal'
import { FolderSyncModal } from './components/FolderSyncModal'
import { useFolderSyncStore } from './stores/folderSync'
import { subscribeCodexEvents } from './stores/codex'
import { WhatsNewHost } from './components/WhatsNewHost'
import { useJobsStore } from './stores/jobs'
import { useInventoryStore } from './stores/inventory'
import { useEventsStore } from './stores/events'
import { useVrmChatStore } from './stores/vrmChat'
import { useHttpChecksStore } from './stores/httpChecks'
import { MonitorTabView } from './components/MonitorTabView'
import { CompareTabView } from './components/CompareTabView'
import { LocaldevTabView } from './features/localdev/LocaldevTabView'
import { LocaldevSettingsModal } from './features/localdev/LocaldevSettingsModal'
import { MetricsHistoryModal } from './components/MetricsHistoryModal'
import { SyncModal } from './components/SyncModal'
import { ExportHostsModal } from './components/ExportHostsModal'
import { CloudImportModal } from './components/CloudImportModal'
import { KnownHostsModal } from './components/KnownHostsModal'
import { CronModal } from './components/CronModal'
import { AiDockHost } from './components/AiDock'
import { ReloadGuardModal } from './components/ReloadGuardModal'
import { RecordingsModal } from './components/RecordingsModal'
import { SettingsModal } from './components/SettingsModal'
import { HelpModal, type HelpTab } from './components/HelpModal'
import { PluginBackgroundLayer, PluginChecksLayer, PluginTabsLayer } from './components/plugins/PluginFrames'
import { PluginCheckSetupPrompt } from './components/plugins/PluginCheckSetup'
import { PluginDbPickPrompt } from './components/plugins/PluginDbDialog'
import { PluginConsentDialog, PluginHostPickPrompt } from './components/plugins/PluginDialogs'
import { PluginThemeHost, resetToBuiltInTheme } from './components/plugins/PluginThemeHost'
import { LANGUAGE_NATIVE, LANGUAGE_TIP } from './components/LanguageSwitcher'
import { invokePluginCommand, startPluginBridge } from './lib/pluginBridge'
import { usePluginChecksStore } from './stores/pluginChecks'
import { pluginRunnable, pluginText, setPluginActionErrorText, usePluginsV2Store } from './stores/pluginsV2'
import { setMarketTexts } from './stores/pluginMarket'
import { useAiChatStore } from './stores/aiChat'
import { PluginPanelModal } from './components/PluginPanelModal'
import { AiExplainPanel } from './components/AiExplainPanel'
import { VrmPanel, useVrmAutoShow } from './components/VrmPanel'
import { UpdateBanner } from './components/UpdateBanner'
import { SftpView } from './features/sftp/SftpView'
import { SftpHome } from './features/sftp/SftpHome'
import { VncView } from './features/vnc/VncView'
import { RdpDock } from './components/RdpDock'
import { HomeView } from './features/navigator/NavigatorHome'
import { NAV_ITEMS, goToSection } from './features/navigator/nav'
import { FeaturesTabView } from './components/FeaturesTabView'
import { translate, useT, type I18nKey } from './i18n'
import { TerminalTabView } from './features/terminal/TerminalTabView'
import { useDataStore } from './stores/data'
import { TOOL_TAB_KINDS, useTabsStore, type ToolTabKind } from './stores/tabs'
import { useSettingsStore } from './stores/settings'
import { useEffectiveTheme } from './stores/pluginTheme'
import { useToastsStore } from './stores/toasts'
import { useUiStore } from './stores/ui'
import { usePluginStore } from './stores/plugins'
import { useMonitorStore } from './stores/monitor'
import { startMonitorAutoStart } from './stores/monitorAutoStart'
import { useTunnelFavoritesStore } from './stores/favorites'
import { useTrayStore } from './stores/tray'
import { useLocaldevStore } from './stores/localdev'
import { useFontsStore } from './stores/fonts'
import { useWatcherStore } from './stores/watcher'
import { useReplicationStore } from './stores/replication'
import { useVaultStore } from './stores/vault'
import { CompareModal } from './components/CompareModal'
import { HostMapModal } from './components/HostMapModal'
import { ToolTabView } from './components/ToolTabView'
import { INFRA_MAP_VISIBLE } from './lib/features'
import { cssUrl } from './lib/backgroundArt'

/** Toast cảnh báo monitoring — chạy ngoài component (trong subscribe) nên đọc ngôn ngữ từ store. */
function formatAlertToast(a: import('@infra/shared').MonitorAlertDto): string {
  const lang = useSettingsStore.getState().language
  if (a.metric === 'offline') {
    return translate(lang, a.kind === 'breach' ? 'monitor.alertOffline' : 'monitor.alertOnline', { host: a.label })
  }
  if (a.metric === 'service') {
    return translate(lang, a.kind === 'breach' ? 'monitor.alertServiceDown' : 'monitor.alertServiceUp', {
      host: a.label,
      service: a.service ?? ''
    })
  }
  const names: Record<string, string> = {
    load: 'Load',
    mem: 'RAM',
    disk: 'Disk',
    steal: 'CPU steal',
    conn: translate(lang, 'monitor.metricConn')
  }
  const metric = names[a.metric] ?? a.metric
  // conn là số tuyệt đối — không gắn %; template i18n không chứa đơn vị
  const unit = a.metric === 'conn' ? '' : '%'
  if (a.kind === 'breach') {
    return translate(lang, 'monitor.alertBreach', {
      host: a.label,
      metric,
      value: `${a.value ?? 0}${unit}`,
      threshold: `${a.threshold ?? 0}${unit}`
    })
  }
  return translate(lang, 'monitor.alertRecover', { host: a.label, metric, value: `${a.value ?? 0}${unit}` })
}

export default function App() {
  const t = useT()
  // Thẻ mở sẵn của Trợ giúp: F1 vào Giới thiệu, Ctrl+/ nhảy thẳng bảng phím tắt
  const [helpTab, setHelpTab] = useState<HelpTab>('about')
  const vaultState = useVaultStore((s) => s.state)
  const { tabs, activeId, openLocal } = useTabsStore()
  const toasts = useToastsStore((s) => s.toasts)
  const dismiss = useToastsStore((s) => s.dismiss)
  const bgImage = useSettingsStore((s) => s.backgroundImage)
  const bgOpacity = useSettingsStore((s) => s.backgroundOpacity)
  const bgBlur = useSettingsStore((s) => s.backgroundBlur)
  const bgPosition = useSettingsStore((s) => s.backgroundPosition)
  const bgFit = useSettingsStore((s) => s.backgroundFit)
  // Theme bố cục: Infra (cột host sổ tại chỗ) hay Navigator (cột trái là menu, nội dung ở vùng chính)
  const layout = useSettingsStore((s) => s.layout)
  const language = useSettingsStore((s) => s.language)
  // Theme đang thật sự áp: theme gốc của theme plugin nếu có (khay vẽ thông báo theo nó)
  const theme = useEffectiveTheme()
  const pluginThemeRef = useSettingsStore((s) => s.pluginTheme)
  // F53: đóng cửa sổ có thu vào khay không — main cần biết, gửi sang mỗi khi đổi
  const closeToTray = useTrayStore((s) => s.closeToTray)
  // Tunnel đã ghim ⭐ — menu khay lọc theo danh sách này (xem effect gửi trayPrefs bên dưới)
  const pinnedTunnelIds = useTunnelFavoritesStore((s) => s.ids)
  // Workbench: cờ này = "cột danh sách host đang thu gọn" (activity bar vẫn còn)
  const sidebarCollapsed = useUiStore((s) => s.sidebarCollapsed)
  const bottomOpen = useUiStore((s) => s.workbenchBottomOpen)
  // Command Palette lên store chung để nút toolbar (TerminalTabView) cũng mở được
  const paletteOpen = useUiStore((s) => s.paletteOpen)
  const cmdHistoryOpen = useUiStore((s) => s.cmdHistoryOpen)
  const vrmPanelOpen = useUiStore((s) => s.vrmPanelOpen)
  useVrmAutoShow()
  const setPaletteOpen = useUiStore((s) => s.setPaletteOpen)
  const togglePalette = useUiStore((s) => s.togglePalette)
  // store chung để Sidebar/palette cùng mở — tránh 2 instance modal dẫm chân nhau
  const modal = useUiStore((s) => s.modal)
  const netTool = useUiStore((s) => s.netTool)
  const pluginChecksIntent = useUiStore((s) => s.pluginChecksIntent)
  const setModal = useUiStore((s) => s.setModal)
  const pluginPanel = usePluginStore((s) => s.panel)
  const monitorActive = useMonitorStore((s) => s.active)
  const monitorDetached = useMonitorStore((s) => s.detached)
  const historyHostId = useMonitorStore((s) => s.historyHostId)
  const pluginCommands = usePluginStore((s) => s.contributions)
  const pluginsV2 = usePluginsV2Store((s) => s.overview?.plugins)
  const watcherEnabled = useWatcherStore((s) => s.enabled)
  const localdevEnabled = useLocaldevStore((s) => s.enabled)
  const allHosts = useDataStore((s) => s.hosts)
  const booted = useRef(false)
  const openedInitialTab = useRef(false)
  /** Đã thử bật monitoring ⚡ tự bật trong vòng đời cửa sổ này — xem effect mở vault. */
  const monitorAutoStartTried = useRef(false)
  /** `t` mới nhất cho callback chạy sau khi danh bạ nạp — đổi ngôn ngữ không làm chạy lại effect. */
  const tRef = useRef(t)
  tRef.current = t

  // F39: đồng bộ danh sách host cần watch sang main mỗi khi bật/tắt hoặc hosts đổi.
  // serial loại (hostname = COM port, không phải TCP); tắt thì store đã gọi watcher.stop().
  useEffect(() => {
    if (!watcherEnabled) return
    const targets = allHosts
      .filter((h) => h.protocol !== 'serial')
      .map((h) => ({ hostId: h.id, host: h.hostname, port: h.port, label: h.label }))
    if (targets.length > 0) window.infra.watcher.start(targets)
  }, [watcherEnabled, allHosts])

  useEffect(() => {
    // refresh chỉ chạy 1 lần; listener thì subscribe/unsubscribe theo vòng đời effect
    // (guard cả effect bằng booted sẽ làm listener chết vĩnh viễn nếu bật StrictMode)
    if (!booted.current) {
      booted.current = true
      void useVaultStore.getState().refresh()
      // Font user tự thêm phải được đăng ký vào document TRƯỚC khi terminal vẽ, nên nạp ở
      // đây chứ không đợi mở Settings (không phụ thuộc vault: font không phải dữ liệu bí mật)
      void useFontsStore.getState().load()
    }
    const offLocked = window.infra.vault.onLocked(() => useVaultStore.getState().markLocked())
    // Auto-sync chạy ở main: không nạp lại thì UI đứng ở bản cũ trong khi vault đã đổi
    const offPulled = window.infra.sync.onPulled((pulled) => {
      void useDataStore.getState().refreshAll()
      const toastLang = useSettingsStore.getState().language
      useToastsStore.getState().push(translate(toastLang, 'sync.autoPulled', { n: pulled }), 'info')
    })
    const offExit = window.infra.terminal.onExit((e) =>
      useTabsStore.getState().applyExit(e.sessionId, e.exitCode, e.reason)
    )
    const offStatus = window.infra.terminal.onStatus((e) =>
      useTabsStore.getState().applyStatus(e.sessionId, e.status, e.detail)
    )
    // Điện thoại mở terminal → tab 📱 ở nền (main gửi tới đúng cửa sổ chính)
    const offRemoteTerm = window.infra.remote.onTerminal((e) => useTabsStore.getState().applyRemoteTerminal(e))
    const offTunnel = window.infra.tunnels.onState((e) =>
      useDataStore.getState().applyTunnelState(e.ruleId, e.status, e.detail)
    )
    const offContrib = window.infra.plugins.onContributionsChanged((list) =>
      usePluginStore.getState().applyContributions(list)
    )
    const offPanel = window.infra.plugins.onPanel((p) => usePluginStore.getState().setPanel(p))
    const offNotify = window.infra.plugins.onNotify((n) => useToastsStore.getState().push(n.message))
    const offSample = window.infra.monitor.onSample((s) => useMonitorStore.getState().applySample(s))
    const offAlert = window.infra.monitor.onAlert((a) =>
      useToastsStore.getState().push(formatAlertToast(a), a.kind === 'breach' ? 'error' : 'info')
    )
    const offDetached = window.infra.monitor.onDetachedState((open) => useMonitorStore.getState().setDetached(open))
    // Dừng từ bất kỳ cửa sổ nào (vd cửa sổ tách rời) → reset store; KHÔNG gọi stopAll lại (tránh vòng lặp)
    const offStopped = window.infra.monitor.onStopped(() =>
      useMonitorStore.setState({ active: false, data: {}, detached: false })
    )
    // F55: kết quả đo replication (đăng ký ở App để cửa sổ nào cũng nhận, kể cả khi panel đóng)
    const offRepl = window.infra.replication.onSample((s) => useReplicationStore.getState().applySnapshot(s))
    const offReplAlert = window.infra.replication.onAlert((a) =>
      useToastsStore.getState().push(a.text, a.kind === 'breach' ? 'error' : 'info')
    )
    window.infra.replication.subscribe()
    // F39: kết quả sweep watcher nền → chấm xanh/đỏ ở sidebar
    const offWatcher = window.infra.watcher.onStatus((list) => useWatcherStore.getState().applyStatuses(list))
    // Trung tâm thông báo: sự kiện mới từ mọi hệ theo dõi + số chưa đọc (chuông ở StatusBar)
    const offEventNew = window.infra.events.onNew((ev) => useEventsStore.getState().applyNew(ev))
    const offEventChanged = window.infra.events.onChanged((n) => useEventsStore.getState().setUnread(n))
    void useEventsStore.getState().refreshUnread()
    // Theo dõi URL: nạp cấu hình + tóm tắt (không cần vault) để Dashboard biết URL nào đang lỗi
    const offHttpSummary = window.infra.httpChecks.onSummary((s) => useHttpChecksStore.getState().applySummary(s))
    void useHttpChecksStore.getState().load()
    // Kiểm kê fleet: tiến độ đợt thu (main gửi từng host xong)
    const offInvProgress = window.infra.inventory.onProgress((p) => useInventoryStore.getState().applyProgress(p))
    // Lịch chạy tự động: lượt bắt đầu/kết thúc (kể cả lượt do scheduler tự chạy khi màn hình đóng)
    const offJobRun = window.infra.jobs.onRunEvent((e) => useJobsStore.getState().applyRunEvent(e))
    // Theo dõi thư mục: watcher chạy ở main nên file được đẩy cả khi tab so lệch đang đóng
    const offFolderSync = window.infra.folderSync.onEvent((e) => useFolderSyncStore.getState().applyEvent(e))
    // Codex: phiên sống ở MAIN nên nó chạy tiếp khi tab Codex đóng hoặc renderer reload — đăng ký
    // ở đây (không phải trong component) để không bỏ event trong lúc panel chưa mount.
    const offCodex = subscribeCodexEvents()
    // Local dev: trạng thái service / tiến độ tải runtime / tiến độ thao tác site (main là nguồn sự thật)
    const offLdService = window.infra.localdev.onServiceEvent((s) =>
      useLocaldevStore.getState().applyServiceEvent(s)
    )
    const offLdRuntime = window.infra.localdev.onRuntimeProgress((p) =>
      useLocaldevStore.getState().applyRuntimeProgress(p)
    )
    const offLdSite = window.infra.localdev.onSiteEvent((e) => useLocaldevStore.getState().applySiteEvent(e))
    // Đọc cờ enabled sớm: quyết định có hiện entry point local dev hay không
    void useLocaldevStore.getState().refreshEnabled()
    return () => {
      offRepl()
      offReplAlert()
      offWatcher()
      offLdService()
      offLdRuntime()
      offLdSite()
      offCodex()
      offPulled()
      offLocked()
      offExit()
      offStatus()
      offRemoteTerm()
      offTunnel()
      offContrib()
      offPanel()
      offNotify()
      offSample()
      offAlert()
      offDetached()
      offStopped()
      offEventNew()
      offEventChanged()
      offHttpSummary()
      offInvProgress()
      offJobRun()
      offFolderSync()
    }
  }, [])

  // F53: main giữ tuỳ chọn khay (đóng-về-khay + ngôn ngữ menu khay, tunnel đã ghim) — gửi lúc
  // khởi động và mỗi khi đổi. Ghim nằm ở localStorage của renderer nên main chỉ biết qua đường này.
  useEffect(() => {
    window.infra.app.setTrayPrefs({ closeToTray, language, pinnedTunnelIds, theme })
  }, [closeToTray, language, pinnedTunnelIds, theme])

  // ⭐ trên menu khay: đổi ghim ở đây (nguồn thật); effect trên gửi lại danh sách cho main
  useEffect(
    () =>
      window.infra.app.onTrayPinToggle((ruleId) => {
        if (typeof ruleId === 'string' && ruleId) useTunnelFavoritesStore.getState().toggle(ruleId)
      }),
    []
  )

  // Workbench: Monitoring bật lên là vào panel đáy (thay cho dock nổi góc phải ở hai theme kia).
  // Chỉ chạy khi cờ ĐỔI — user đóng panel trong lúc đang theo dõi thì không bị mở lại.
  useEffect(() => {
    if (layout === 'workbench' && monitorActive) useUiStore.getState().openWorkbenchBottom('monitor')
  }, [layout, monitorActive])

  /**
   * Plugin v2: cầu nối iframe ↔ main, và những gì main gửi sang (ảnh chụp mới, hộp chọn host, toast,
   * mở chat AI). Một lần cho cả vòng đời cửa sổ, không theo vault: Plugin Center xem được lúc khoá.
   */
  useEffect(() => {
    const stopBridge = startPluginBridge()
    const store = usePluginsV2Store.getState()
    void store.load()
    const offChanged = window.infra.pluginsV2.onChanged((o) => usePluginsV2Store.getState().apply(o))
    void usePluginChecksStore.getState().load()
    const offChecks = window.infra.pluginChecks.onChanged((o) => usePluginChecksStore.getState().apply(o))
    const offPick = window.infra.pluginsV2.onPickHost((q) => usePluginsV2Store.getState().pushPick(q))
    const offDb = window.infra.pluginsV2.onPickDb((q) => usePluginsV2Store.getState().pushDb(q))
    const offSetup = window.infra.pluginsV2.onCheckSetup((q) => usePluginsV2Store.getState().pushSetup(q))
    const offNotify = window.infra.pluginsV2.onNotify((n) =>
      // Luôn kèm tên plugin: chữ trong toast là của plugin, không phải của app
      useToastsStore.getState().push(`🧩 ${n.pluginName}: ${n.message}`, n.kind === 'error' || n.kind === 'warning' ? 'error' : 'info')
    )
    const offChat = window.infra.pluginsV2.onOpenChat((req) => {
      useAiChatStore.getState().startPluginChat({ pluginName: req.pluginName, title: req.title, brief: req.brief }, req.question, req.hostIds)
      useUiStore.getState().setModal('ai')
    })
    return () => {
      stopBridge()
      offChanged()
      offChecks()
      offPick()
      offDb()
      offSetup()
      offNotify()
      offChat()
    }
  }, [])

  // Câu báo lỗi thao tác plugin theo ngôn ngữ đang dùng (store không gọi được hook i18n)
  useEffect(() => {
    setPluginActionErrorText((error) => translate(language, `pv2.err.${error}` as I18nKey))
    const tr = (key: string, params?: Record<string, string | number>): string => translate(language, key as I18nKey, params)
    setMarketTexts({
      install: (r) => tr(`pv2.mk.ierr.${r.error}`, { detail: r.detail ?? '' }),
      installed: (name, version, updated) => (updated ? tr('pv2.mk.updatedToast', { name, v: version }) : tr('pv2.mk.installedToast', { name })),
      githubStart: (error, detail) => tr(`pv2.gh.err.${error}`, { detail: detail ?? '' }),
      githubResult: (r) => (r.ok ? tr('pv2.gh.ok', { login: r.login ?? 'GitHub' }) : tr(`pv2.gh.err.${r.error}`, { detail: r.detail ?? '' }))
    })
  }, [language])

  useEffect(() => {
    if (vaultState !== 'unlocked') return
    const refreshed = useDataStore.getState().refreshAll()
    void usePluginStore.getState().refresh()
    // F15: bật các tunnel có cờ "tự bật" — main tự chặn lần gọi thứ hai trong cùng tiến trình
    // (khoá rồi mở lại vault không làm bật lại tunnel user đã chủ ý dừng)
    void window.infra.tunnels.autoStart()
    /**
     * Monitoring ⚡ tự bật — cùng nhịp với tunnel ở trên, nhưng phải ĐỢI danh bạ nạp xong: cần nhãn
     * host để dựng card, và cần biết host nào đã bị xoá. Chỉ một lần mỗi cửa sổ: khoá rồi mở lại
     * vault không được bật lại monitoring user đã chủ ý bấm Dừng.
     */
    if (!monitorAutoStartTried.current) {
      monitorAutoStartTried.current = true
      void refreshed
        .then(() => {
          // Danh bạ nạp hỏng (refreshAll đã tự báo lỗi): chưa tính là đã thử — lần mở vault sau thử lại
          if (!useDataStore.getState().loaded) {
            monitorAutoStartTried.current = false
            return null
          }
          return startMonitorAutoStart()
        })
        .then((res) => {
          if (!res) return
          const push = useToastsStore.getState().push
          if (res.started > 0) push(tRef.current('monitor.autoStarted', { n: res.started }), 'info')
          // Nói ra phần không bật được — im lặng thì user chỉ thấy thiếu card mà không biết vì sao
          if (res.missing > 0) push(tRef.current('monitor.autoStartMissing', { n: res.missing }), 'error')
        })
        .catch((e: unknown) => {
          useToastsStore.getState().push(tRef.current('monitor.autoStartFailed', { error: String(e) }), 'error')
        })
    }
    if (!openedInitialTab.current) {
      openedInitialTab.current = true
      // Mặc định khởi động vào Dashboard (activeId=null = home, không cần mở gì);
      // chọn "Terminal" trong Settings thì auto-mở shell local như bản cũ
      if (useTabsStore.getState().tabs.length === 0 && useSettingsStore.getState().startupPage === 'terminal') {
        void openLocal()
      }
    }
  }, [vaultState, openLocal])

  // Báo main phiên terminal đang active (cho plugin api.terminal.getActiveSessionId)
  useEffect(() => {
    const tab = tabs.find((tb) => tb.id === activeId)
    let sid: string | null = null
    if (tab && tab.kind === 'terminal') {
      const pane = tab.panes.find((p) => p.id === tab.activePaneId) ?? tab.panes[0]
      sid = pane?.sessionId ?? null
    }
    window.infra.terminal.setActive(sid)
  }, [tabs, activeId])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      // vault đang khoá: không cho shortcut mở tab/modal sau lưng màn hình khoá
      if (useVaultStore.getState().state !== 'unlocked') return
      // Command palette: Ctrl+Shift+P
      if (event.ctrlKey && event.shiftKey && event.code === 'KeyP') {
        event.preventDefault()
        event.stopPropagation()
        togglePalette()
        return
      }
      // F24 — ô tìm lệnh đã chạy: Ctrl+Shift+R.
      //
      // CỐ Ý không dùng Ctrl+R: trong terminal đó là reverse-search của bash/readline, chiếm nó
      // ở tầng app (handler này chạy ở pha capture, trước xterm) là lấy mất một phím người ta
      // đã dùng hàng năm. Hai đường đi song song. `preventDefault` vẫn cần vì Chromium coi
      // Ctrl+Shift+R là hard-reload — thiếu nó là mất cả phiên terminal đang mở.
      if (event.ctrlKey && event.shiftKey && event.code === 'KeyR') {
        event.preventDefault()
        event.stopPropagation()
        const ui = useUiStore.getState()
        // MỞ đi qua `setModal` để được đếm lượt dùng như mọi lối vào khác (menu ⋯, lưới, catalog);
        // ĐÓNG thì gọi cờ trực tiếp — đóng không phải là "dùng công cụ".
        if (ui.cmdHistoryOpen) ui.setCmdHistoryOpen(false)
        else setModal('cmd-history')
        return
      }
      // Trợ giúp: F1 (không có modifier nên phải xét TRƯỚC guard ctrlKey bên dưới)
      if (event.code === 'F1') {
        event.preventDefault()
        event.stopPropagation()
        setHelpTab('about')
        setModal('help')
        return
      }
      // Ctrl+/ — bảng phím tắt. code 'Slash' là phím vật lý, không lệ thuộc layout
      if (event.ctrlKey && !event.shiftKey && event.code === 'Slash') {
        event.preventDefault()
        event.stopPropagation()
        setHelpTab('shortcuts')
        setModal('help')
        return
      }
      if (!event.ctrlKey) return
      const state = useTabsStore.getState()
      if (event.shiftKey && event.code === 'Tab') {
        event.preventDefault()
        event.stopPropagation()
        state.cycleTab(-1)
      } else if (event.code === 'Tab') {
        event.preventDefault()
        event.stopPropagation()
        state.cycleTab(1)
      } else if (event.shiftKey && event.code === 'KeyT') {
        event.preventDefault()
        event.stopPropagation()
        void state.openLocal()
      } else if (event.shiftKey && event.code === 'KeyW') {
        event.preventDefault()
        event.stopPropagation()
        if (state.activeId) state.closeTab(state.activeId)
      } else if (event.shiftKey && event.code === 'KeyD') {
        event.preventDefault()
        event.stopPropagation()
        void state.splitLocal()
      } else if (event.shiftKey && event.code === 'KeyB') {
        event.preventDefault()
        event.stopPropagation()
        if (state.activeId) state.toggleBroadcast(state.activeId)
      } else if (event.shiftKey && event.code === 'KeyH') {
        event.preventDefault()
        event.stopPropagation()
        useUiStore.getState().toggleSidebar()
      } else if (!event.shiftKey && event.code === 'KeyJ') {
        // Ctrl+J: panel đáy của theme Workbench (kiểu VS Code). Theme khác không có panel này nên
        // để phím đi tiếp xuống terminal (Ctrl+J là ký tự xuống dòng). Đọc layout từ store vì
        // effect này đăng ký một lần.
        if (useSettingsStore.getState().layout !== 'workbench') return
        event.preventDefault()
        event.stopPropagation()
        useUiStore.getState().toggleWorkbenchBottom()
      } else if (event.shiftKey && event.code === 'KeyI') {
        /**
         * Ctrl+Shift+I: chat với nhân vật — thay cho câu gọi "Hey Companion". Bấm lần nữa là đóng.
         *
         * Nhân vật đang tắt thì bật lên rồi mở chat khi dựng xong (`openWhenReady`): model nạp mất vài
         * giây, gửi yêu cầu mở ngay lúc bấm là gửi vào một panel chưa có. Phím này trống: menu mặc
         * định của Electron (nơi Ctrl+Shift+I mở DevTools) đã gỡ, bản dev mở DevTools bằng F12.
         */
        event.preventDefault()
        event.stopPropagation()
        const ui = useUiStore.getState()
        const chat = useVrmChatStore.getState()
        if (ui.vrmPanelOpen && chat.attached) chat.requestToggle()
        else {
          chat.setOpenWhenReady(true)
          if (!ui.vrmPanelOpen) ui.setVrmPanelOpen(true)
        }
      } else if (!event.shiftKey && event.code === 'KeyI') {
        event.preventDefault()
        event.stopPropagation()
        // Trợ lý AI là panel ghim nên Ctrl+I TẮT/BẬT: panel không có backdrop, đóng nó bằng
        // cùng phím vừa mở là phản xạ đúng (Esc thuộc terminal ở đây, không đóng panel).
        const ui = useUiStore.getState()
        if (ui.aiPanelOpen) ui.setAiPanelOpen(false)
        else setModal('ai')
      }
    }
    // capture: chặn trước khi xterm xử lý (Ctrl+I là ký tự Tab trong terminal — không chặn sẽ dính cả 2)
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [])

  if (vaultState === 'loading') {
    return <div className="bg-app h-screen" />
  }

  // Khoá vault: phủ VaultGate dạng overlay, KHÔNG unmount cây tab —
  // unmount sẽ dispose xterm → mất sạch scrollback dù session trong main vẫn sống (auto-lock 15')
  const locked = vaultState !== 'unlocked'

  const paletteCommands: Command[] = [
    // Theme Navigator: Dashboard đã nằm trong bộ `nav-*` bên dưới — không thêm lệnh trùng.
    ...(layout === 'navigator'
      ? []
      : [{ id: 'open-dashboard', label: t('menu.dashboard'), run: () => goToSection('dashboard') }]),
    // Theme Navigator: mỗi mục cũng gọi được từ palette — ĐỦ bộ, kể cả mục user đã tắt trên cột
    // trái (tắt là bỏ khỏi cột, không phải cấm dùng; palette là lối vào còn lại của nó).
    ...(layout === 'navigator'
      ? NAV_ITEMS.map((item) => ({
          id: `nav-${item.id}`,
          label: `${item.icon} ${t(item.titleKey)}`,
          run: () => goToSection(item.id)
        }))
      : []),
    { id: 'open-workspaces', label: t('menu.workspaces'), run: () => useTabsStore.getState().openToolTab('workspaces') },
    { id: 'open-bulk', label: t('menu.bulk'), run: () => useTabsStore.getState().openToolTab('bulk') },
    { id: 'open-monitor', label: t('menu.monitor'), run: () => setModal('monitor') },
    { id: 'open-notifications', label: t('menu.notifications'), run: () => useTabsStore.getState().openToolTab('notifications') },
    { id: 'open-http-checks', label: t('menu.httpChecks'), run: () => useTabsStore.getState().openToolTab('http-checks') },
    {
      id: 'open-client-import',
      label: t('menu.clientImport'),
      // Nhãn menu rút gọn còn "Nhập từ client khác…" (bốn tên client làm nó bị cắt trong sidebar),
      // nhưng người ta tìm bằng đúng tên client mình đang dùng — palette lọc cả `hint` nên gõ
      // "putty" / "moba" / "winscp" / "termius" vẫn ra
      hint: 'PuTTY MobaXterm WinSCP Termius',
      run: () => setModal('client-import')
    },
    { id: 'open-inventory', label: t('menu.inventory'), run: () => useTabsStore.getState().openToolTab('inventory') },
    { id: 'open-runbooks', label: t('menu.runbooks'), run: () => setModal('runbooks') },
    { id: 'open-jobs', label: t('menu.jobs'), run: () => setModal('jobs') },
    { id: 'open-mcp', label: t('menu.mcp'), run: () => useTabsStore.getState().openToolTab('mcp') },
    { id: 'open-setup', label: t('menu.setup'), run: () => useTabsStore.getState().openToolTab('setup') },
    // "điện thoại" / "phone" / "QR" để gõ tìm được dù không nhớ tên tính năng
    { id: 'open-remote', label: t('menu.remote'), hint: 'phone QR cloudflare', run: () => useTabsStore.getState().openToolTab('remote') },
    { id: 'open-docker', label: t('menu.docker'), run: () => useTabsStore.getState().openToolTab('docker') },
    { id: 'open-office', label: t('menu.office'), run: () => useTabsStore.getState().openToolTab('office') },
    { id: 'open-db-locks', label: t('menu.dbLocks'), run: () => useTabsStore.getState().openToolTab('db-locks') },
    { id: 'open-skills', label: t('menu.skills'), hint: 'skill AI agent learn', run: () => useTabsStore.getState().openToolTab('skills') },
    { id: 'open-daily-report', label: t('menu.dailyReport'), hint: 'daily report summary today work log', run: () => useTabsStore.getState().openToolTab('daily-report') },
    { id: 'open-local-api', label: t('menu.localApi'), hint: 'api rest token http cmdb terraform', run: () => useTabsStore.getState().openToolTab('api') },
    ...(INFRA_MAP_VISIBLE ? [{ id: 'open-infra-map', label: t('menu.infraMap'), run: () => useTabsStore.getState().openToolTab('infra-map') }] : []),
    { id: 'open-security', label: t('menu.security'), run: () => setModal('security') },
    { id: 'open-folder-sync', label: t('menu.folderSync'), run: () => useTabsStore.getState().openToolTab('folder-sync') },
    { id: 'open-monitor-tab', label: `📊 ${t('monitor.openInTab')}`, run: () => useTabsStore.getState().openMonitorTab() },
    { id: 'open-processes', label: t('menu.processes'), run: () => useTabsStore.getState().openToolTab('processes') },
    { id: 'open-services', label: t('menu.services'), run: () => useTabsStore.getState().openToolTab('services') },
    { id: 'open-compare', label: t('menu.compare'), run: () => setModal('compare') },
    { id: 'open-compare-tab', label: `🔍 ${t('compare.openInTab')}`, run: () => useTabsStore.getState().openCompareTab() },
    { id: 'open-hostmap', label: t('menu.hostmap'), run: () => setModal('hostmap') },
    // Local dev: chỉ hiện lệnh khi tính năng đã bật (tránh loãng palette cho user chỉ dùng SSH).
    // "Dừng mọi service" luôn hiện khi đã bật — escape hatch cho process kẹt.
    ...(localdevEnabled
      ? [
          { id: 'open-localdev', label: t('menu.localdev'), run: () => useTabsStore.getState().openLocaldevTab() },
          { id: 'localdev-settings', label: `⚙ ${t('settings.localdev')}`, run: () => setModal('localdev-settings') },
          { id: 'localdev-stop-all', label: t('localdev.stopAll'), run: () => void useLocaldevStore.getState().stopAll() }
        ]
      : []),
    // Theme Workbench: panel đáy gọi được từ palette (Tunnels / Snippets… đã có lệnh mở chung ở trên)
    ...(layout === 'workbench'
      ? [
          // Panel đáy: bật/tắt + mở thẳng từng tab
          {
            id: 'wb-bottom-toggle',
            label: `⬒ ${t('workbench.bottomToggle')}`,
            run: () => useUiStore.getState().toggleWorkbenchBottom()
          },
          ...WORKBENCH_BOTTOM_TABS_META.map((b) => ({
            id: `wb-bottom-${b.id}`,
            label: `⬒ ${b.icon} ${t(b.titleKey)}`,
            run: () => useUiStore.getState().openWorkbenchBottom(b.id)
          }))
        ]
      : []),
    // Trang SFTP: ở theme Navigator đã có lệnh `nav-sftp` phía trên; theme Infra/Workbench mở dạng tab
    ...(layout !== 'navigator'
      ? [{ id: 'open-sftp', label: t('menu.sftp'), run: () => useTabsStore.getState().openToolTab('files') }]
      : []),
    { id: 'open-net', label: t('menu.net'), run: () => setModal('net') },
    { id: 'open-ai', label: t('menu.ai'), run: () => setModal('ai') },
    { id: 'open-replication', label: `🔁 ${t('repl.title')}`, run: () => useTabsStore.getState().openToolTab('replication') },
    { id: 'open-recordings', label: t('menu.recordings'), run: () => setModal('recordings') },
    { id: 'open-features', label: t('menu.features'), run: () => useTabsStore.getState().openToolTab('features') },
    { id: 'open-sync', label: t('menu.sync'), run: () => setModal('sync') },
    { id: 'export-hosts', label: t('menu.export'), run: () => setModal('export-hosts') },
    { id: 'do-import', label: t('menu.doImport'), run: () => setModal('do-import') },
    { id: 'known-hosts', label: t('menu.knownHosts'), run: () => setModal('known-hosts') },
    { id: 'disk-usage', label: t('menu.diskUsage'), run: () => useTabsStore.getState().openToolTab('disk-usage') },
    { id: 'cron', label: t('menu.cron'), run: () => setModal('cron') },
    { id: 'key-rotate', label: t('menu.keyRotate'), run: () => useTabsStore.getState().openToolTab('key-rotate') },
    { id: 'pkg-updates', label: t('menu.pkgUpdates'), run: () => useTabsStore.getState().openToolTab('pkg-updates') },
    {
      id: 'cmd-history',
      label: t('menu.cmdHistory'),
      hint: 'Ctrl+Shift+R',
      // `setModal` chứ không `setCmdHistoryOpen` trực tiếp: nó là nơi ĐẾM lượt dùng cho lưới
      // công cụ Dashboard, nên đi tắt qua nó thì mở bằng palette không bao giờ kiếm được điểm
      // để giành một ô trên lưới. Store tự chuyển 'cmd-history' sang cờ overlay.
      run: () => setModal('cmd-history')
    },
    { id: 'open-snippets', label: t('menu.snippets'), run: () => useTabsStore.getState().openToolTab('snippets') },
    { id: 'open-tunnels', label: t('menu.tunnels'), run: () => setModal('tunnels') },
    {
      id: 'open-tunnels-tab',
      label: `🔀 ${t('tunnel.title')} — ${t('tabs.openInTab')}`,
      run: () => useTabsStore.getState().openToolTab('tunnels')
    },
    {
      id: 'open-tunnels-detached',
      label: `⧉ ${t('tunnel.title')} — ${t('tunnel.detach')}`,
      run: () => void window.infra.tunnels.openDetached()
    },
    { id: 'open-keys', label: `🔑 ${t('sidebar.keys')}`, run: () => setModal('keys') },
    { id: 'open-settings', label: t('menu.settings'), run: () => setModal('settings') },
    // Đổi ngôn ngữ bằng bàn phím. Nhãn ghi cả chữ "Ngôn ngữ / Language / 言語" để gõ thứ tiếng nào cũng tìm ra
    ...(['vi', 'en', 'ja'] as const)
      .filter((l) => l !== language)
      .map((l) => ({
        id: `set-language-${l}`,
        label: `🌐 ${LANGUAGE_TIP}: ${LANGUAGE_NATIVE[l]}`,
        run: () => useSettingsStore.getState().setLanguage(l)
      })),
    { id: 'open-plugins', label: t('menu.plugins'), run: () => useTabsStore.getState().openToolTab('plugins') },
    { id: 'open-logs', label: t('menu.openLogs'), run: () => window.infra.terminal.openLogFolder() },
    {
      id: 'open-help',
      label: t('menu.help'),
      hint: 'F1',
      run: () => {
        setHelpTab('about')
        setModal('help')
      }
    },
    {
      id: 'open-help-shortcuts',
      label: `❓ ${t('help.tab.shortcuts')}`,
      hint: 'Ctrl+/',
      run: () => {
        setHelpTab('shortcuts')
        setModal('help')
      }
    },
    {
      id: 'open-help-tab',
      label: `❓ ${t('help.title')} — ${t('tabs.openInTab')}`,
      run: () => useTabsStore.getState().openToolTab('help')
    },
    { id: 'toggle-sidebar', label: t('menu.toggleSidebar'), run: () => useUiStore.getState().toggleSidebar() },
    // Lối thoát khỏi theme plugin (cùng với mục trên khay): chỉ hiện khi đang chọn một theme plugin
    ...(pluginThemeRef !== null ? [{ id: 'theme-plugin-reset', label: t('theme.plugin.paletteReset'), run: resetToBuiltInTheme }] : []),
    ...pluginCommands.map((c) => ({
      id: `plugin-${c.pluginId}-${c.commandId}`,
      label: c.title,
      hint: 'plugin',
      run: () => {
        const tab = tabs.find((tb) => tb.id === activeId)
        const sid =
          tab && tab.kind === 'terminal'
            ? ((tab.panes.find((p) => p.id === tab.activePaneId) ?? tab.panes[0])?.sessionId ?? null)
            : null
        void window.infra.plugins.invokeCommand(c.pluginId, c.commandId, sid)
      }
    })),
    // Plugin v2: mỗi trang (tab) và mỗi lệnh của plugin đang chạy được là một dòng palette
    ...(pluginsV2 ?? []).filter(pluginRunnable).flatMap((p) => [
      ...p.tabs.map((page) => ({
        id: `plugin-v2-tab-${p.id}-${page.id}`,
        label: `🧩 ${pluginText(page, language)}`,
        hint: p.name,
        run: () => useTabsStore.getState().openPluginTab(p.id, page.id)
      })),
      ...p.commands.map((cmd) => ({
        id: `plugin-v2-cmd-${p.id}-${cmd.id}`,
        label: pluginText(cmd, language),
        hint: p.name,
        run: () => {
          if (p.background) {
            invokePluginCommand(p.id, cmd.id, null)
            return
          }
          // Không có trang nền: lệnh tới tab đầu tiên — mở (hoặc đưa ra trước) để user thấy kết quả.
          // Tab mới mở thì lệnh chờ tới khi trang qua kiểm.
          const first = p.tabs[0]
          if (!first) return
          useTabsStore.getState().openPluginTab(p.id, first.id)
          invokePluginCommand(p.id, cmd.id, first.id)
        }
      }))
    ])
  ]

  return (
    // isolate: App root là stacking context riêng → ảnh nền ở z âm nằm trên nền bg-app
    // nhưng dưới MỌI nội dung & overlay (modal/prompt/palette) mà không cần nâng z nội dung
    // overflow-clip: ảnh nền -inset-8 tràn ra ngoài; clip (khác hidden) không cho code cuộn phần tràn đó → app không bị trượt lên
    <div className="ui-app bg-app text-content relative isolate flex h-screen flex-col overflow-clip">
      {bgImage && (
        <div
          aria-hidden
          // -inset-8 để mép blur tràn ra ngoài viewport (body overflow:hidden cắt), tránh viền nhạt
          // ui-bg-image: móc cho theme plugin (ẩn / pha ảnh nền của người dùng với nền của theme)
          className="ui-bg-image pointer-events-none absolute -inset-8"
          style={{
            zIndex: -10,
            backgroundImage: cssUrl(bgImage),
            backgroundSize: bgFit,
            backgroundPosition: bgPosition,
            backgroundRepeat: 'no-repeat',
            opacity: bgOpacity,
            filter: bgBlur > 0 ? `blur(${bgBlur}px)` : undefined
          }}
        />
      )}
      {/* Theme plugin: <link> + thuộc tính trên <html> + lớp trang trí (z -5 sau nội dung, z 45 trên nội dung, dưới modal/toast) */}
      <PluginThemeHost />
      <div className="flex min-h-0 flex-1">
        {/* Cột trái theo theme: Infra = danh sách host sổ tại chỗ; Navigator = menu, nội dung ở vùng chính */}
        {layout === 'navigator' ? (
          <NavRail />
        ) : layout === 'workbench' ? (
          // Dòng thương hiệu trải ngang qua cả thanh icon lẫn cột danh sách host, nên hai cột nằm trong một khung dọc
          <div className="flex shrink-0 flex-col" style={RAIL_BG}>
            <WorkbenchBrand />
            <div className="flex min-h-0 flex-1">
              <ActivityBar />
              {!sidebarCollapsed && <SidePanel />}
            </div>
          </div>
        ) : (
          <Sidebar />
        )}
        <div className="flex min-w-0 flex-1 flex-col">
          <UpdateBanner />
          <TabsBar />
          {/* data-vrm-peek: nhân vật thỉnh thoảng ló lên chào ở vùng này (useVrmPeek) */}
          <div data-vrm-peek className="relative flex-1 overflow-hidden">
            {/* Tab ẩn được giấu bằng CSS (active=false), KHÔNG unmount — unmount xterm → mất scrollback */}
            <div className="relative h-full">
              {/* Home = màn hình nằm dưới các tab, hiện khi không tab nào active (nút 🏠 / đóng hết tab):
                  Dashboard ở theme Infra, hoặc mục đang chọn trên NavRail ở theme Navigator */}
              <HomeView active={activeId === null} />
              {tabs.map((tab) => {
                if (tab.kind === 'sftp') return <SftpView key={tab.id} tab={tab} active={tab.id === activeId} />
                if (tab.kind === 'vnc') return <VncView key={tab.id} tab={tab} active={tab.id === activeId} />
                if (tab.kind === 'monitor') return <MonitorTabView key={tab.id} tab={tab} active={tab.id === activeId} />
                if (tab.kind === 'compare') return <CompareTabView key={tab.id} active={tab.id === activeId} />
                if (tab.kind === 'localdev') return <LocaldevTabView key={tab.id} active={tab.id === activeId} />
                if (tab.kind === 'features') return <FeaturesTabView key={tab.id} active={tab.id === activeId} />
                if (tab.kind === 'files') return <SftpHome key={tab.id} active={tab.id === activeId} />
                {
                  /* Mọi tab công cụ CÒN LẠI đều do ToolTabView vẽ. Kiểm theo danh sách chứ
                     không viết tay từng `kind ===`: thêm công cụ mới mà quên nối vào đây thì
                     tab mở ra lại là một terminal, và lỗi đó chỉ lộ khi có người bấm thử.
                     Các kind có view riêng (monitor/compare/localdev/features) đã return ở trên. */
                }
                // Tab plugin: iframe nằm ở PluginTabsLayer bên dưới (không được nằm trong danh sách này)
                if (tab.kind === 'plugin') return null
                if ((TOOL_TAB_KINDS as readonly string[]).includes(tab.kind)) {
                  return <ToolTabView key={tab.id} kind={tab.kind as ToolTabKind} active={tab.id === activeId} />
                }
                return <TerminalTabView key={tab.id} tab={tab} active={tab.id === activeId} />
              })}
              {/* Sau tabs.map, thứ tự theo lúc tạo: kéo đổi chỗ tab không di chuyển iframe (di chuyển = tải lại trang) */}
              <PluginTabsLayer activeId={activeId} />
            </div>
          </div>
          {/* Workbench: panel đáy (Monitoring / Log / Tunnels) dưới vùng tab, Ctrl+J — terminal tự fit lại qua ResizeObserver */}
          {layout === 'workbench' && bottomOpen && <BottomPanel />}
        </div>
        {/* Hai công cụ AI — MỘT cột DOCK bên phải, chọn nhau bằng tab. Dock nằm TRONG flex row
            nên nó chiếm chỗ thật và terminal hẹp lại nhường chỗ (xterm tự fit qua ResizeObserver)
            thay vì bị che. Đặt ở đây, không phải ở khối modal bên dưới: ui.modal chỉ giữ một giá
            trị nên mở Snippets giữa lúc đang hỏi AI sẽ làm mất câu hỏi. Có ở CẢ BA theme.

            Mỗi panel tự chạy (giữ state của nó) nhưng KHÔNG tự vẽ khung — nó gọi `renderSpec` để
            góp nội dung, còn `AiDockShell` mới quyết bề rộng và có vẽ thanh tab hay không. Gom
            spec qua mảng chứ không lồng component: shell phải thấy CẢ HAI mới biết đang mở mấy
            cái. */}
        <AiDockHost />
      </div>
      <StatusBar />

      <PromptsHost />
      <PluginBackgroundLayer />
      <PluginChecksLayer />
      <PluginConsentDialog />
      <PluginHostPickPrompt />
      <PluginDbPickPrompt />
      <PluginCheckSetupPrompt />
      <WhatsNewHost locked={locked} />
      {paletteOpen && <CommandPalette onClose={() => setPaletteOpen(false)} extraCommands={paletteCommands} />}
      {cmdHistoryOpen && <CommandHistoryPalette onClose={() => useUiStore.getState().setCmdHistoryOpen(false)} />}
      {modal === 'tunnels' && <TunnelsModal consumeIntent onClose={() => setModal(null)} />}
      {modal === 'keys' && <KeysModal onClose={() => setModal(null)} />}
      {modal === 'notifications' && <NotificationsModal onClose={() => setModal(null)} />}
      {modal === 'client-import' && <ClientImportModal onClose={() => setModal(null)} />}
      {modal === 'runbooks' && <RunbooksModal onClose={() => setModal(null)} />}
      {modal === 'jobs' && <JobsModal checks={pluginChecksIntent ?? undefined} onClose={() => setModal(null)} />}
      {modal === 'security' && <SecurityAuditModal onClose={() => setModal(null)} />}
      {modal === 'folder-sync' && <FolderSyncModal onClose={() => setModal(null)} />}
      {modal === 'net' && (
        <NetToolboxModal
          initialTool={netTool ?? undefined}
          onClose={() => {
            setModal(null)
            useUiStore.getState().clearNetTool()
          }}
        />
      )}
      {modal === 'monitor' && <MonitorModal onClose={() => setModal(null)} />}
      {modal === 'sync' && <SyncModal onClose={() => setModal(null)} />}
      {modal === 'export-hosts' && <ExportHostsModal onClose={() => setModal(null)} />}
      {modal === 'do-import' && <CloudImportModal onClose={() => setModal(null)} />}
      {modal === 'known-hosts' && <KnownHostsModal onClose={() => setModal(null)} />}
      {modal === 'cron' && <CronModal onClose={() => setModal(null)} />}
      {modal === 'recordings' && <RecordingsModal onClose={() => setModal(null)} />}
      {modal === 'settings' && <SettingsModal onClose={() => setModal(null)} />}
      {modal === 'compare' && <CompareModal onClose={() => setModal(null)} />}
      {modal === 'hostmap' && <HostMapModal onClose={() => setModal(null)} />}
      {modal === 'localdev-settings' && <LocaldevSettingsModal onClose={() => setModal(null)} />}
      {modal === 'help' && <HelpModal initialTab={helpTab} onClose={() => setModal(null)} />}
      {historyHostId && (
        <MetricsHistoryModal
          hostId={historyHostId}
          // label: ưu tiên dock đang chạy, fallback danh sách host (xem lịch sử khi monitor đã dừng)
          label={
            useMonitorStore.getState().data[historyHostId]?.label ??
            useDataStore.getState().hosts.find((h) => h.id === historyHostId)?.label ??
            historyHostId
          }
          onClose={() => useMonitorStore.getState().setHistoryHost(null)}
        />
      )}
      {/* Ẩn dock góc phải khi: (a) đã tách ra cửa sổ riêng, HOẶC (b) đang mở Monitoring trong tab
          (nút – trong tab đóng tab → dock hiện lại → chuyển qua lại giữa tab và dock). */}
      {/* Dock nổi góc phải — trừ theme Workbench: ở đó Monitoring có chỗ cố định trong panel đáy */}
      {layout !== 'workbench' && monitorActive && !monitorDetached && !tabs.some((t) => t.kind === 'monitor') && (
        <MonitorDock />
      )}
      <RdpDock />{/* tự return null khi không có tunnel RDP nào */}
      {pluginPanel && (
        <PluginPanelModal panel={pluginPanel} onClose={() => usePluginStore.getState().setPanel(null)} />
      )}
      <AiExplainPanel />{/* tự return null khi không có yêu cầu giải thích */}
      {vrmPanelOpen && <VrmPanel onClose={() => useUiStore.getState().setVrmPanelOpen(false)} />}
      <ReloadGuardModal />{/* hỏi lại khi bấm Ctrl+R / F5; tự return null khi chưa bấm */}

      {/* Mọi <Modal> portal vào đây, kể cả modal mở từ trong SidePanel (`relative`) của Workbench —
          xem MODAL_LAYER_ID. Đặt TRƯỚC màn khoá + toast để thứ tự lớp giữ nguyên như cũ. */}
      <div id={MODAL_LAYER_ID} className="contents" />

      {locked && (
        <div className="absolute inset-0 z-[100]">
          <VaultGate />
        </div>
      )}

      {toasts.length > 0 && (
        <div className="absolute right-3 bottom-9 z-50 flex flex-col gap-2">
          {toasts.map((toast) => (
            <button
              key={toast.id}
              data-kind={toast.kind}
              className={`ui-toast max-w-96 rounded border px-3 py-2 text-left text-xs shadow-lg ${
                toast.kind === 'error'
                  ? 'border-danger/60 bg-danger/15 text-danger'
                  : 'border-edge-strong bg-elevated text-content'
              }`}
              onClick={() => dismiss(toast.id)}
            >
              {toast.message}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
