import type { SetupJobDto, SetupSessionDto } from './setup'
import { computeSetupProgress, type SetupStepStatus } from './setupProgress'
import type { SetupSnapshotDiff } from './setupSnapshot'

/**
 * Dựng biên bản `.md` của một phiên cài đặt.
 *
 * Hai phần tách bạch: phần **app tự đo** (gói, dịch vụ, cổng, user, file sửa, mọi lệnh đã chạy)
 * lấy từ máy và nhật ký của app; phần **agent viết** (tóm tắt, việc còn lại) nằm riêng một mục và
 * ghi rõ là do agent viết. Lệnh, output và tóm tắt đưa vào đây đều ĐÃ được che bí mật.
 */

export type SetupReportLang = 'vi' | 'en' | 'ja'

interface Labels {
  title: string
  host: string
  started: string
  ended: string
  result: string
  results: Record<'finished' | 'stopped' | 'failed' | 'other', string>
  agent: string
  approval: string
  approvalModes: Record<'each' | 'plan', string>
  commands: string
  commandsLine: (ran: number, failed: number, denied: number) => string
  request: string
  agentSummary: string
  agentWrote: string
  noSummary: string
  measured: string
  installed: string
  upgraded: string
  removed: string
  pkg: string
  version: string
  from: string
  to: string
  noPackages: string
  noSnapshot: string
  services: string
  enabled: string
  disabled: string
  ports: string
  opened: string
  closed: string
  users: string
  added: string
  files: string
  noFiles: string
  plan: string
  allCommands: string
  noCommands: string
  status: Record<SetupJobDto['status'], string>
  approvedBy: Record<'user' | 'plan', string>
  exit: string
  edited: string
  backup: string
  diffCut: string
  secrets: string
  secretsNote: string
  failedTails: string
  lastLines: (n: number) => string
  stepStatus: Record<SetupStepStatus, string>
  footer: (version: string) => string
  duration: (ms: number) => string
  none: string
}

function durationText(ms: number, h: string, m: string, s: string): string {
  const total = Math.max(0, Math.round(ms / 1000))
  const hours = Math.floor(total / 3600)
  const minutes = Math.floor((total % 3600) / 60)
  const seconds = total % 60
  if (hours > 0) return `${hours}${h} ${String(minutes).padStart(2, '0')}${m}`
  if (minutes > 0) return `${minutes}${m} ${String(seconds).padStart(2, '0')}${s}`
  return `${seconds}${s}`
}

const LABELS: Record<SetupReportLang, Labels> = {
  vi: {
    title: 'Biên bản cài đặt',
    host: 'Máy',
    started: 'Bắt đầu',
    ended: 'Kết thúc',
    result: 'Kết quả',
    results: { finished: 'Hoàn tất', stopped: 'Đã dừng giữa chừng', failed: 'Không bật được phiên', other: 'Chưa xong' },
    agent: 'Agent',
    approval: 'Cách duyệt',
    approvalModes: { each: 'Duyệt từng lệnh', plan: 'Duyệt theo danh sách' },
    commands: 'Lệnh',
    commandsLine: (ran, failed, denied) => `${ran} đã chạy · ${failed} lỗi · ${denied} bị từ chối`,
    request: 'Yêu cầu',
    agentSummary: 'Tóm tắt của agent',
    agentWrote: '_Phần này do agent viết._',
    noSummary: '_Agent không gửi tóm tắt._',
    measured: 'Thay đổi trên máy (app tự đo)',
    installed: 'Gói đã cài',
    upgraded: 'Gói đã nâng cấp',
    removed: 'Gói đã gỡ',
    pkg: 'Gói',
    version: 'Phiên bản',
    from: 'Từ',
    to: 'Lên',
    noPackages: 'Không có gói nào thay đổi.',
    noSnapshot: '_Không chụp được hiện trạng máy sau phiên, nên không so sánh được gói, dịch vụ, cổng và user._',
    services: 'Dịch vụ',
    enabled: 'Bật mới',
    disabled: 'Đã tắt',
    ports: 'Cổng đang nghe',
    opened: 'Mở mới',
    closed: 'Đã đóng',
    users: 'User mới',
    added: 'Thêm',
    files: 'File đã sửa',
    noFiles: 'Không có file cấu hình nào bị sửa.',
    plan: 'Kế hoạch',
    allCommands: 'Toàn bộ lệnh',
    noCommands: 'Không có lệnh nào.',
    status: { awaiting: 'chờ duyệt', queued: 'chờ chạy', running: 'đang chạy', done: 'xong', failed: 'lỗi', denied: 'bị từ chối', stopped: 'bị dừng', timeout: 'quá giờ', blocked: 'bị chặn' },
    approvedBy: { user: 'bạn duyệt', plan: 'nằm trong danh sách đã duyệt' },
    exit: 'mã thoát',
    edited: 'Bạn đã sửa lệnh trước khi duyệt. Lệnh agent gửi:',
    backup: 'Bản sao file cũ',
    diffCut: 'Phần khác nhau dài, chỉ ghi phần đầu.',
    secrets: 'Bí mật giữ chỗ',
    secretsNote: 'Agent chỉ thấy tên. Giá trị do bạn nhập hoặc app sinh, được thay vào lúc chạy trên máy, không ghi vào biên bản này.',
    failedTails: 'Output của lệnh lỗi',
    lastLines: (n) => `${n} dòng cuối`,
    stepStatus: { pending: 'chưa làm', running: 'đang làm', done: 'xong', failed: 'lỗi', skipped: 'bỏ qua' },
    footer: (version) => `_Tạo bởi Infra Companion ${version}. Phần "app tự đo" lấy từ máy và nhật ký của app, không do agent viết. Bí mật trong lệnh và output đã được che._`,
    duration: (ms) => durationText(ms, ' giờ', ' phút', ' giây'),
    none: '—'
  },
  en: {
    title: 'Setup report',
    host: 'Host',
    started: 'Started',
    ended: 'Ended',
    result: 'Result',
    results: { finished: 'Completed', stopped: 'Stopped part-way', failed: 'Session could not start', other: 'Not finished' },
    agent: 'Agent',
    approval: 'Approval',
    approvalModes: { each: 'Every command', plan: 'Approved command list' },
    commands: 'Commands',
    commandsLine: (ran, failed, denied) => `${ran} ran · ${failed} failed · ${denied} declined`,
    request: 'Request',
    agentSummary: 'Agent summary',
    agentWrote: '_Written by the agent._',
    noSummary: '_The agent did not send a summary._',
    measured: 'Changes on the host (measured by the app)',
    installed: 'Installed packages',
    upgraded: 'Upgraded packages',
    removed: 'Removed packages',
    pkg: 'Package',
    version: 'Version',
    from: 'From',
    to: 'To',
    noPackages: 'No package changed.',
    noSnapshot: '_The host could not be inspected after the session, so packages, services, ports and users are not compared._',
    services: 'Services',
    enabled: 'Newly enabled',
    disabled: 'Disabled',
    ports: 'Listening ports',
    opened: 'Newly open',
    closed: 'Closed',
    users: 'New users',
    added: 'Added',
    files: 'Changed files',
    noFiles: 'No configuration file was changed.',
    plan: 'Plan',
    allCommands: 'All commands',
    noCommands: 'No commands.',
    status: { awaiting: 'awaiting approval', queued: 'queued', running: 'running', done: 'done', failed: 'failed', denied: 'declined', stopped: 'stopped', timeout: 'timed out', blocked: 'blocked' },
    approvedBy: { user: 'approved by you', plan: 'in the approved list' },
    exit: 'exit code',
    edited: 'You edited this command before approving it. The agent sent:',
    backup: 'Backup of the old file',
    diffCut: 'The diff is long; only the beginning is shown.',
    secrets: 'Secret placeholders',
    secretsNote: 'The agent only saw the names. You entered or generated the values in the app; they were filled in on the host when the commands ran and are not in this report.',
    failedTails: 'Output of failed commands',
    lastLines: (n) => `last ${n} lines`,
    stepStatus: { pending: 'not started', running: 'in progress', done: 'done', failed: 'failed', skipped: 'skipped' },
    footer: (version) => `_Generated by Infra Companion ${version}. The "measured by the app" parts come from the host and the app's own log, not from the agent. Secrets in commands and output are masked._`,
    duration: (ms) => durationText(ms, 'h', 'm', 's'),
    none: '—'
  },
  ja: {
    title: 'セットアップ記録',
    host: 'ホスト',
    started: '開始',
    ended: '終了',
    result: '結果',
    results: { finished: '完了', stopped: '途中で停止', failed: 'セッションを開始できませんでした', other: '未完了' },
    agent: 'エージェント',
    approval: '承認方法',
    approvalModes: { each: 'コマンドごと', plan: 'コマンド一覧で一括' },
    commands: 'コマンド',
    commandsLine: (ran, failed, denied) => `実行 ${ran} · 失敗 ${failed} · 拒否 ${denied}`,
    request: '依頼内容',
    agentSummary: 'エージェントの要約',
    agentWrote: '_この部分はエージェントが書いたものです。_',
    noSummary: '_エージェントは要約を送りませんでした。_',
    measured: 'ホストの変更（アプリが計測）',
    installed: 'インストールしたパッケージ',
    upgraded: '更新したパッケージ',
    removed: '削除したパッケージ',
    pkg: 'パッケージ',
    version: 'バージョン',
    from: '旧',
    to: '新',
    noPackages: '変更されたパッケージはありません。',
    noSnapshot: '_セッション後のホストを確認できなかったため、パッケージ・サービス・ポート・ユーザーを比較できません。_',
    services: 'サービス',
    enabled: '新たに有効化',
    disabled: '無効化',
    ports: '待ち受けポート',
    opened: '新たに開放',
    closed: '閉鎖',
    users: '新しいユーザー',
    added: '追加',
    files: '変更されたファイル',
    noFiles: '変更された設定ファイルはありません。',
    plan: '計画',
    allCommands: '全コマンド',
    noCommands: 'コマンドはありません。',
    status: { awaiting: '承認待ち', queued: '待機中', running: '実行中', done: '完了', failed: '失敗', denied: '拒否', stopped: '停止', timeout: 'タイムアウト', blocked: 'ブロック' },
    approvedBy: { user: 'あなたが承認', plan: '承認済みの一覧に含まれる' },
    exit: '終了コード',
    edited: '承認前にあなたがコマンドを編集しました。エージェントが送ったコマンド:',
    backup: '元のファイルのバックアップ',
    diffCut: '差分が長いため、先頭のみ記載しています。',
    secrets: 'シークレットのプレースホルダー',
    secretsNote: 'エージェントが見たのは名前だけです。値はあなたがアプリで入力または生成し、実行時にホスト上で埋め込まれました。このレポートには記載していません。',
    failedTails: '失敗したコマンドの出力',
    lastLines: (n) => `最後の ${n} 行`,
    stepStatus: { pending: '未着手', running: '実行中', done: '完了', failed: '失敗', skipped: 'スキップ' },
    footer: (version) => `_Infra Companion ${version} が作成。「アプリが計測」の部分はホストとアプリのログから取得したもので、エージェントが書いたものではありません。コマンドと出力の秘密情報は伏せてあります。_`,
    duration: (ms) => durationText(ms, '時間', '分', '秒'),
    none: '—'
  }
}

/** Giờ địa phương `YYYY-MM-DD HH:mm:ss`. */
export function formatSetupTime(ms: number): string {
  const d = new Date(ms)
  const p = (n: number): string => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`
}

/** Rào code đủ dài để nội dung có chứa ``` cũng không làm vỡ khối. */
function fence(text: string, lang = ''): string {
  const longest = Math.max(0, ...[...text.matchAll(/`+/g)].map((match) => match[0].length))
  const bar = '`'.repeat(Math.max(3, longest + 1))
  return `${bar}${lang}\n${text}\n${bar}`
}

/** Ô bảng Markdown: dấu `|` và xuống dòng làm vỡ bảng. */
function cell(text: string): string {
  return text.replace(/\|/g, '\\|').replace(/\r?\n/g, ' ')
}

const STATUS_ICON: Record<SetupJobDto['status'], string> = {
  awaiting: '⏳',
  queued: '⏳',
  running: '▶',
  done: '✅',
  failed: '❌',
  denied: '🚫',
  stopped: '⏹',
  timeout: '⌛',
  blocked: '⛔'
}

const STEP_ICON: Record<SetupStepStatus, string> = { pending: '○', running: '▶', done: '✅', failed: '❌', skipped: '–' }

export interface SetupReportInput {
  lang: SetupReportLang
  appVersion: string
  session: SetupSessionDto
  /** null = không chụp được hiện trạng sau phiên. */
  diff: SetupSnapshotDiff | null
  /** jobId → các dòng output cuối của lệnh lỗi (đã che bí mật). */
  failedTails: Record<string, string[]>
  /** Đổi được để test; mặc định giờ địa phương. */
  formatTime?: (ms: number) => string
}

/** Số dòng phần khác nhau tối đa của mỗi file ghi vào biên bản. */
const REPORT_DIFF_LINES = 200

export function renderSetupReport(input: SetupReportInput): string {
  const t = LABELS[input.lang]
  const time = input.formatTime ?? formatSetupTime
  const { session, diff } = input
  const out: string[] = []
  const endedAt = session.endedAt ?? session.jobs.reduce((max, job) => Math.max(max, job.endedAt ?? 0), session.startedAt)
  const ran = session.jobs.filter((job) => job.startedAt !== undefined).length
  const failed = session.jobs.filter((job) => job.status === 'failed' || job.status === 'timeout').length
  const denied = session.jobs.filter((job) => job.status === 'denied' || job.status === 'blocked').length
  const result = session.status === 'finished' || session.status === 'stopped' || session.status === 'failed' ? session.status : 'other'

  out.push(`# ${t.title}: ${session.hostLabel}`, '')
  out.push('| | |', '|---|---|')
  out.push(`| ${t.host} | ${cell(session.hostLabel)}${session.os ? ` (${cell(session.os.name)})` : ''} |`)
  out.push(`| ${t.started} | ${time(session.startedAt)} |`)
  out.push(`| ${t.ended} | ${time(endedAt)} (${t.duration(endedAt - session.startedAt)}) |`)
  out.push(`| ${t.result} | ${t.results[result]} |`)
  out.push(`| ${t.agent} | ${cell(session.agentClient ?? t.none)} |`)
  out.push(`| ${t.approval} | ${t.approvalModes[session.approvalMode]} |`)
  out.push(`| ${t.commands} | ${t.commandsLine(ran, failed, denied)} |`, '')

  if (session.request.trim()) {
    out.push(`## ${t.request}`, '')
    out.push(...session.request.trim().split(/\r?\n/).map((line) => `> ${line}`), '')
  }

  out.push(`## ${t.agentSummary}`, '')
  if (session.agentSummary?.trim()) out.push(t.agentWrote, '', session.agentSummary.trim(), '')
  else out.push(t.noSummary, '')

  out.push(`## ${t.measured}`, '')
  if (!diff) {
    out.push(t.noSnapshot, '')
  } else {
    out.push(`### ${t.installed} (${diff.installed.length})`, '')
    if (diff.installed.length === 0 && diff.upgraded.length === 0 && diff.removed.length === 0) out.push(t.noPackages, '')
    if (diff.installed.length > 0) {
      out.push(`| ${t.pkg} | ${t.version} |`, '|---|---|')
      for (const pkg of diff.installed) out.push(`| ${cell(pkg.name)} | ${cell(pkg.version)} |`)
      out.push('')
    }
    if (diff.upgraded.length > 0) {
      out.push(`### ${t.upgraded} (${diff.upgraded.length})`, '', `| ${t.pkg} | ${t.from} | ${t.to} |`, '|---|---|---|')
      for (const pkg of diff.upgraded) out.push(`| ${cell(pkg.name)} | ${cell(pkg.from)} | ${cell(pkg.to)} |`)
      out.push('')
    }
    if (diff.removed.length > 0) {
      out.push(`### ${t.removed} (${diff.removed.length})`, '', `| ${t.pkg} | ${t.version} |`, '|---|---|')
      for (const pkg of diff.removed) out.push(`| ${cell(pkg.name)} | ${cell(pkg.version)} |`)
      out.push('')
    }
    const pair = (title: string, a: string, aItems: string[], b: string, bItems: string[]): void => {
      if (aItems.length === 0 && bItems.length === 0) return
      out.push(`### ${title}`, '')
      if (aItems.length > 0) out.push(`- ${a}: ${aItems.map((item) => `\`${item}\``).join(', ')}`)
      if (bItems.length > 0) out.push(`- ${b}: ${bItems.map((item) => `\`${item}\``).join(', ')}`)
      out.push('')
    }
    pair(t.services, t.enabled, diff.servicesEnabled, t.disabled, diff.servicesDisabled)
    pair(t.ports, t.opened, diff.portsOpened, t.closed, diff.portsClosed)
    if (diff.usersAdded.length > 0) {
      out.push(`### ${t.users}`, '', `- ${t.added}: ${diff.usersAdded.map((user) => `\`${user.name}\` (uid ${user.uid})`).join(', ')}`, '')
    }
  }

  out.push(`### ${t.files} (${session.changedFiles.length})`, '')
  if (session.changedFiles.length === 0) out.push(t.noFiles, '')
  else out.push(...session.changedFiles.map((file) => `- \`${file}\``), '')

  if (session.plan.steps.length > 0) {
    const progress = computeSetupProgress(session.plan.steps, session.jobs, { ended: true, now: endedAt })
    out.push(`## ${t.plan}`, '')
    progress.steps.forEach((step, index) => {
      const count = step.total > 0 ? ` (${step.done}/${step.total})` : ''
      out.push(`${index + 1}. ${STEP_ICON[step.status]} ${step.title}${count} — ${t.stepStatus[step.status]}`)
    })
    out.push('')
  }

  out.push(`## ${t.allCommands} (${session.jobs.length})`, '')
  if (session.jobs.length === 0) out.push(t.noCommands, '')
  for (const job of session.jobs) {
    const bits = [
      job.startedAt !== undefined ? time(job.startedAt).slice(11) : time(job.requestedAt).slice(11),
      job.startedAt !== undefined ? t.duration((job.endedAt ?? endedAt) - job.startedAt) : null,
      t.status[job.status],
      job.exitCode !== undefined && job.exitCode !== null ? `${t.exit} ${job.exitCode}` : null,
      job.approvedBy ? t.approvedBy[job.approvedBy] : null
    ].filter((bit): bit is string => bit !== null)
    out.push(`**#${job.seq}** ${STATUS_ICON[job.status]} ${bits.join(' · ')}`, '')
    out.push(fence(job.editedCommand ?? job.command, 'bash'), '')
    if (job.file && job.file.diff.length > 0) {
      // Phần khác nhau đã che bí mật từ lúc dựng; biên bản giữ tối đa chừng này dòng
      const shown = job.file.diff.slice(0, REPORT_DIFF_LINES)
      out.push(fence(shown.map((line) => (line.kind === '@' ? `@@ ${line.text} @@` : `${line.kind}${line.text}`)).join('\n'), 'diff'), '')
      if (job.file.diffTruncated || job.file.diff.length > REPORT_DIFF_LINES) out.push(`_${t.diffCut}_`, '')
    }
    if (job.file?.backupPath) out.push(`- ${t.backup}: \`${job.file.backupPath}\``, '')
    if (job.editedCommand !== undefined) out.push(`_${t.edited}_`, '', fence(job.command, 'bash'), '')
    if (job.detail && job.status !== 'done') out.push(`> ${cell(job.detail)}`, '')
  }

  const secrets = session.secrets ?? []
  if (secrets.length > 0) {
    out.push(`## ${t.secrets}`, '', t.secretsNote, '', ...secrets.map((secret) => `- \`{{secret:${secret.name}}}\``), '')
  }

  const tails = session.jobs.filter((job) => (input.failedTails[job.id]?.length ?? 0) > 0)
  if (tails.length > 0) {
    out.push(`## ${t.failedTails}`, '')
    for (const job of tails) {
      const lines = input.failedTails[job.id]
      out.push(`**#${job.seq}** — ${t.lastLines(lines.length)}`, '', fence(lines.join('\n')), '')
    }
  }

  out.push('---', '', t.footer(input.appVersion), '')
  return out.join('\n')
}

/** Tên file biên bản: `YYYY-MM-DD_HH-mm.md` theo giờ địa phương. */
export function setupReportFileName(ms: number): string {
  return `${formatSetupTime(ms).slice(0, 16).replace(' ', '_').replace(':', '-')}.md`
}

/** Tên thư mục an toàn cho nhãn host (Windows cấm `\ / : * ? " < > |`). */
export function setupReportFolderName(label: string): string {
  const cleaned = label.replace(/[\\/:*?"<>|\u0000-\u001F]/g, '_').replace(/[. ]+$/, '').trim()
  return cleaned.slice(0, 80) || 'host'
}
