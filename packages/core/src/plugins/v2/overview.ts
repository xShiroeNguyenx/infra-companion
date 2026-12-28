import { createHash } from 'node:crypto'
import type { PluginV2ConsentRequestDto, PluginV2Dto, PluginsV2OverviewDto } from '@infra/shared'
import { assetExtension } from './assets'
import type { BrokerPluginInfo } from './broker'
import type { DiscoverV2Result, DiscoveredPluginV2 } from './discover'
import { isCompatibleWithApp, type PluginManifestV2 } from './manifest'
import { consentStatus, grantConsent, type PluginConsent } from './permissions'
import { pluginsInstalledSince, type PluginEntryState, type PluginsV2State } from './state'

/**
 * Ghép kết quả quét đĩa + trạng thái đã lưu thành những gì main cần: DTO cho Plugin Center, danh
 * sách cho broker, hộp đồng ý. Hàm thuần — main chỉ còn đọc file và gọi.
 */

const WEEK_MS = 7 * 24 * 60 * 60 * 1000

export function pluginV2Dto(d: DiscoveredPluginV2, entry: PluginEntryState | undefined, appVersion: string): PluginV2Dto {
  const m = d.manifest
  const consent = entry?.consent ?? null
  const status = consentStatus(m, d.scriptDigests, consent, d.themeDigests)
  return {
    id: m.id,
    name: m.name,
    version: m.version,
    description: m.description,
    author: m.author,
    category: m.category,
    tags: [...m.tags],
    icon: m.icon ? { ...m.icon } : null,
    permissions: [...m.permissions],
    tabs: m.contributes.tabs.map((t) => ({ id: t.id, title: t.title, titles: { ...t.titles }, entry: t.entry, icon: t.icon ? { ...t.icon } : null })),
    commands: m.contributes.commands.map((c) => ({ id: c.id, title: c.title, titles: { ...c.titles } })),
    hasBackground: m.background !== null,
    background: m.background,
    checks: m.contributes.checks.map((c) => ({
      id: c.id,
      title: c.title,
      titles: { ...c.titles },
      target: c.target,
      scripts: m.contributes.scripts.filter((s) => c.scripts.includes(s.id)).map((s) => ({ id: s.id, file: s.file, interpreter: s.interpreter, description: s.description })),
      defaultEveryMinutes: c.defaultEveryMinutes,
      minEveryMinutes: c.minEveryMinutes
    })),
    themes: m.contributes.themes.map((t) => ({
      id: t.id,
      name: t.name,
      names: { ...t.names },
      base: t.base,
      style: t.style,
      preview: t.preview,
      terminal: t.terminal ? { ...t.terminal } : null
    })),
    scriptCount: m.contributes.scripts.length,
    enabled: entry?.enabled ?? false,
    favorite: entry?.favorite ?? false,
    installedAt: entry?.installedAt ?? d.modifiedAt,
    updatedAt: entry?.updatedAt ?? d.modifiedAt,
    modifiedAt: d.modifiedAt,
    consent: status.state,
    consentChanges:
      status.state === 'changed'
        ? {
            addedPermissions: [...status.addedPermissions],
            changedScripts: [...status.changedScripts],
            addedScripts: [...status.addedScripts],
            changedThemes: [...status.changedThemes],
            addedThemes: [...status.addedThemes]
          }
        : null,
    grantedHosts: consent?.hosts.length ?? 0,
    compatible: isCompatibleWithApp(m, appVersion),
    minAppVersion: m.minAppVersion,
    // Main gắn nguồn sau (nó giữ danh sách nguồn + khoá); core chỉ biết thư mục trên đĩa
    origin: null
  }
}

export function buildPluginsV2Overview(scan: DiscoverV2Result, state: PluginsV2State, appVersion: string, now: number): PluginsV2OverviewDto {
  return {
    plugins: scan.valid.map((d) => pluginV2Dto(d, state.plugins[d.id], appVersion)),
    invalid: scan.invalid.map((i) => ({ id: i.id, errors: [...i.errors] })),
    activity: state.activity.map((a) => ({ ...a })),
    installedLastWeek: pluginsInstalledSince(state, now - WEEK_MS)
  }
}

/** Danh sách cho broker. Plugin không có trong trạng thái (chưa đồng bộ) coi như tắt. */
export function brokerPluginsFrom(scan: DiscoverV2Result, state: PluginsV2State): BrokerPluginInfo[] {
  return scan.valid.map((d) => {
    const e = state.plugins[d.id]
    return {
      id: d.id,
      name: d.manifest.name,
      manifest: d.manifest,
      scriptDigests: { ...d.scriptDigests },
      themeDigests: { ...d.themeDigests },
      enabled: e?.enabled ?? false,
      consent: e?.consent ?? null
    }
  })
}

/**
 * Dấu của đúng những gì người dùng đồng ý: id, version, quyền, digest từng script, digest từng theme.
 * Thứ tự cố định để cùng gói luôn ra cùng dấu.
 */
export function consentToken(
  manifest: Pick<PluginManifestV2, 'id' | 'version' | 'permissions'>,
  scriptDigests: Record<string, string>,
  themeDigests: Record<string, string> = {}
): string {
  const sorted = (map: Record<string, string>): [string, string | undefined][] =>
    Object.keys(map)
      .sort()
      .map((id) => [id, map[id]])
  const payload = JSON.stringify({
    id: manifest.id,
    version: manifest.version,
    permissions: [...manifest.permissions].sort(),
    scripts: sorted(scriptDigests),
    themes: sorted(themeDigests)
  })
  return createHash('sha256').update(payload, 'utf8').digest('hex')
}

/**
 * Nội dung hộp "Cho phép plugin…". `readScript` đọc file script / CSS trong gói (đã chuẩn hoá đường
 * dẫn); đọc không được thì ném — main báo lỗi thay vì cho duyệt thứ người dùng không thấy.
 */
export function buildConsentRequest(d: DiscoveredPluginV2, previous: PluginConsent | null, readScript: (file: string) => string): PluginV2ConsentRequestDto {
  const m = d.manifest
  const prevPerms = new Set(previous?.permissions ?? [])
  const prevThemes = previous?.themes ?? {}
  return {
    pluginId: m.id,
    name: m.name,
    version: m.version,
    author: m.author,
    firstTime: previous === null,
    permissions: [...m.permissions],
    newPermissions: m.permissions.filter((p) => !prevPerms.has(p)),
    scripts: m.contributes.scripts.map((s) => {
      const before = previous?.scripts[s.id]
      return {
        id: s.id,
        file: s.file,
        interpreter: s.interpreter,
        description: s.description,
        source: readScript(s.file),
        added: before === undefined,
        changed: before !== undefined && before !== d.scriptDigests[s.id]
      }
    }),
    themes: m.contributes.themes.map((t) => {
      const files = (d.themeFiles[t.id] ?? []).map((f) => f.path)
      const before = prevThemes[t.id]
      return {
        id: t.id,
        name: t.name,
        base: t.base,
        style: t.style,
        // File style lên đầu: nó là thứ được nạp, các file CSS khác chỉ vào được qua @import của nó
        css: files
          .filter((f) => assetExtension(f) === '.css')
          .sort((a, b) => Number(b === t.style) - Number(a === t.style))
          .map((path) => ({ path, source: readScript(path) })),
        assets: files.filter((f) => assetExtension(f) !== '.css'),
        added: before === undefined,
        changed: before !== undefined && before !== d.themeDigests[t.id]
      }
    }),
    token: consentToken(m, d.scriptDigests, d.themeDigests)
  }
}

export type ApplyConsentResult = { ok: true; consent: PluginConsent } | { ok: false; error: 'stale' }

/**
 * Người dùng bấm "Cho phép" trên hộp có dấu `token`. Gói trên đĩa lúc này phải còn đúng thứ đã hiện
 * (không ai thay script trong lúc hộp đang mở), nếu không thì từ chối để renderer hỏi lại.
 */
export function applyConsent(d: DiscoveredPluginV2, previous: PluginConsent | null, token: string): ApplyConsentResult {
  if (token !== consentToken(d.manifest, d.scriptDigests, d.themeDigests)) return { ok: false, error: 'stale' }
  return { ok: true, consent: grantConsent(d.manifest, d.scriptDigests, previous, d.themeDigests) }
}
