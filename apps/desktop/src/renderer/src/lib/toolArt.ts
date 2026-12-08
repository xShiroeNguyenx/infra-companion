import type { Tone } from '../components/surface'
import artAi from '../assets/tools/tool-ai.webp?inline'
import artAiDiagnose from '../assets/tools/tool-ai-diagnose.webp?inline'
import artBulk from '../assets/tools/tool-bulk.webp?inline'
import artCmdHistory from '../assets/tools/tool-cmd-history.webp?inline'
import artCompare from '../assets/tools/tool-compare.webp?inline'
import artCron from '../assets/tools/tool-cron.webp?inline'
import artDiskUsage from '../assets/tools/tool-disk-usage.webp?inline'
import artDocker from '../assets/tools/tool-docker.webp?inline'
import artFeatures from '../assets/tools/tool-features.webp?inline'
import artFiles from '../assets/tools/tool-files.webp?inline'
import artFolderSync from '../assets/tools/tool-folder-sync.webp?inline'
import artHelp from '../assets/tools/tool-help.webp?inline'
import artHostmap from '../assets/tools/tool-hostmap.webp?inline'
import artHttpChecks from '../assets/tools/tool-http-checks.webp?inline'
import artInventory from '../assets/tools/tool-inventory.webp?inline'
import artJobs from '../assets/tools/tool-jobs.webp?inline'
import artKeyRotate from '../assets/tools/tool-key-rotate.webp?inline'
import artLogTail from '../assets/tools/tool-log-tail.webp?inline'
import artMcp from '../assets/tools/tool-mcp.webp?inline'
import artMonitor from '../assets/tools/tool-monitor.webp?inline'
import artNet from '../assets/tools/tool-net.webp?inline'
import artNotifications from '../assets/tools/tool-notifications.webp?inline'
import artOffice from '../assets/tools/tool-office.webp?inline'
import artPkgUpdates from '../assets/tools/tool-pkg-updates.webp?inline'
import artProcesses from '../assets/tools/tool-processes.webp?inline'
import artRecordings from '../assets/tools/tool-recordings.webp?inline'
import artReplication from '../assets/tools/tool-replication.webp?inline'
import artRunbooks from '../assets/tools/tool-runbooks.webp?inline'
import artServices from '../assets/tools/tool-services.webp?inline'
import artSettings from '../assets/tools/tool-settings.webp?inline'
import artSnippets from '../assets/tools/tool-snippets.webp?inline'
import artTunnels from '../assets/tools/tool-tunnels.webp?inline'
import artWatcher from '../assets/tools/tool-watcher.webp?inline'
import artWorkspaces from '../assets/tools/tool-workspaces.webp?inline'
import artFeaturesBanner from '../assets/tools/features-banner.webp?inline'

export { artFeatures, artFeaturesBanner }

/**
 * Hình + màu của từng công cụ ở theme Neon — dùng chung cho lưới công cụ trên Dashboard và tab
 * "Tất cả tính năng", để một công cụ chỉ có MỘT hình ở mọi nơi.
 *
 * Khoá = `toolKey()` (tên modal/tab, vd SFTP là `files`) cộng ba mục đặc biệt: `watcher` (toggle),
 * `localdev` (tab) và `all-features` (ô "Tất cả").
 *
 * Hình cắt từ ảnh mẫu của user: WebP nền trong suốt 64–80px, ~2–5 KB mỗi hình. Công cụ chưa có
 * hình (`art` trống) vẫn dùng emoji trong `menu.*`, chỉ khung + màu đổi. Theme khác không dùng
 * hình — Neon đang là theme thử.
 */
export const TOOL_ART: Readonly<Record<string, { art?: string; tone: Tone }>> = {
  // Phiên làm việc
  workspaces: { art: artWorkspaces, tone: 'blue' },
  snippets: { art: artSnippets, tone: 'violet' },
  'cmd-history': { art: artCmdHistory, tone: 'blue' },
  tunnels: { art: artTunnels, tone: 'cyan' },
  files: { art: artFiles, tone: 'amber' },
  'folder-sync': { art: artFolderSync, tone: 'pink' },
  recordings: { art: artRecordings, tone: 'violet' },
  // Cả fleet
  bulk: { art: artBulk, tone: 'amber' },
  monitor: { art: artMonitor, tone: 'blue' },
  watcher: { art: artWatcher, tone: 'pink' },
  notifications: { art: artNotifications, tone: 'amber' },
  'http-checks': { art: artHttpChecks, tone: 'blue' },
  inventory: { art: artInventory, tone: 'violet' },
  'pkg-updates': { art: artPkgUpdates, tone: 'cyan' },
  'key-rotate': { art: artKeyRotate, tone: 'cyan' },
  jobs: { art: artJobs, tone: 'blue' },
  mcp: { art: artMcp, tone: 'pink' },
  remote: { tone: 'cyan' },
  office: { art: artOffice, tone: 'blue' },
  docker: { art: artDocker, tone: 'blue' },
  // Chẩn đoán
  runbooks: { art: artRunbooks, tone: 'blue' },
  processes: { art: artProcesses, tone: 'violet' },
  services: { art: artServices, tone: 'violet' },
  'disk-usage': { art: artDiskUsage, tone: 'blue' },
  'log-tail': { art: artLogTail, tone: 'pink' },
  cron: { art: artCron, tone: 'pink' },
  replication: { art: artReplication, tone: 'blue' },
  compare: { art: artCompare, tone: 'amber' },
  net: { art: artNet, tone: 'cyan' },
  hostmap: { art: artHostmap, tone: 'violet' },
  'ai-diagnose': { art: artAiDiagnose, tone: 'violet' },
  // Bí mật & an ninh, dữ liệu — chưa có hình
  keys: { tone: 'amber' },
  'known-hosts': { tone: 'cyan' },
  security: { tone: 'cyan' },
  sync: { tone: 'blue' },
  'export-hosts': { tone: 'violet' },
  'do-import': { tone: 'blue' },
  'client-import': { tone: 'violet' },
  // Ứng dụng
  ai: { art: artAi, tone: 'pink' },
  'codex-dock': { tone: 'violet' },
  plugins: { tone: 'pink' },
  vrm: { tone: 'pink' },
  settings: { art: artSettings, tone: 'blue' },
  help: { art: artHelp, tone: 'pink' },
  localdev: { tone: 'cyan' },
  'all-features': { art: artFeatures, tone: 'violet' }
}
