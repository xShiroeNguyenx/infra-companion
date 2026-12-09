import { useMemo, useState } from 'react'
import {
  HIGHLIGHT_COLORS,
  HIGHLIGHT_PRESET_IDS,
  highlightPresetRules,
  matchingHighlightPreset,
  type HighlightPresetId,
  MAX_HIGHLIGHT_RULES,
  checkHighlightPattern,
  highlightColors,
  highlightLine,
  type HighlightColor,
  type HighlightRule,
  type PatternProblem
} from '@infra/shared'
import { useT, type I18nKey } from '../i18n'
import { useSettingsStore } from '../stores/settings'
import { newRuleId, useTermHighlightStore } from '../stores/termHighlight'
import { MonGlyph } from './MonitorGlyphs'
import { RadioDot, SettingsCard, Switch, choiceCls } from './SettingsParts'
import { ConfirmModal, Select, TextInput } from './ui'

/**
 * F25 — Cài đặt → Tô màu & báo động: danh sách mẫu + ô thử.
 *
 * Ô thử tồn tại vì regex là thứ người ta viết sai trước rồi mới viết đúng: dán một dòng log
 * thật vào là thấy ngay mẫu nào khớp, tô ra sao, có báo động không — thay vì phải đợi đúng
 * dòng đó xuất hiện lại trên server.
 */

const PROBLEM_KEY: Record<PatternProblem, I18nKey> = {
  empty: 'hl.err.empty',
  'too-long': 'hl.err.tooLong',
  invalid: 'hl.err.invalid',
  'matches-empty': 'hl.err.matchesEmpty',
  risky: 'hl.err.risky'
}

const PRESET_KEY: Record<HighlightPresetId, I18nKey> = {
  default: 'hl.preset.default',
  syslog: 'hl.preset.syslog',
  weblog: 'hl.preset.weblog',
  cicd: 'hl.preset.cicd'
}

const PRESET_DESC_KEY: Record<HighlightPresetId, I18nKey> = {
  default: 'hl.presetDesc.default',
  syslog: 'hl.presetDesc.syslog',
  weblog: 'hl.presetDesc.weblog',
  cicd: 'hl.presetDesc.cicd'
}

const COLOR_KEY: Record<HighlightColor, I18nKey> = {
  red: 'hl.color.red',
  yellow: 'hl.color.yellow',
  green: 'hl.color.green',
  blue: 'hl.color.blue',
  purple: 'hl.color.purple'
}

/** Log mẫu cho khung xem trước — nội dung cố định, không lấy từ máy nào. */
const SAMPLE_LOG = [
  '[INFO] 2026-12-09 10:20:01 Service started on port 8080',
  "[WARN] 2026-12-09 10:20:03 Config option 'timeout' is deprecated",
  '[ERROR] 2026-12-09 10:20:05 Failed to connect to database',
  '[CRITICAL] 2026-12-09 10:20:06 Out of memory (OOM)',
  '[OK] 2026-12-09 10:20:08 Deployment completed'
]

export function HighlightRulesSection() {
  const t = useT()
  const theme = useSettingsStore((s) => (s.theme === 'light' ? 'light' : 'dark'))
  const enabled = useTermHighlightStore((s) => s.enabled)
  const rules = useTermHighlightStore((s) => s.rules)
  const compiled = useTermHighlightStore((s) => s.compiled)
  const setEnabled = useTermHighlightStore((s) => s.setEnabled)
  const setRules = useTermHighlightStore((s) => s.setRules)
  const [sample, setSample] = useState('')
  /** Bộ mẫu user vừa bấm, đang chờ xác nhận ghi đè danh sách hiện tại. */
  const [pendingPreset, setPendingPreset] = useState<HighlightPresetId | null>(null)
  const activePreset = useMemo(() => matchingHighlightPreset(rules), [rules])
  // Danh sách đang trống hoặc đang đúng một bộ dựng sẵn thì không mất gì — đổi luôn, khỏi hỏi
  const pickPreset = (id: HighlightPresetId): void => {
    if (rules.length === 0 || activePreset !== null) setRules(highlightPresetRules(id))
    else setPendingPreset(id)
  }

  const update = (id: string, patch: Partial<HighlightRule>): void => setRules(rules.map((r) => (r.id === id ? { ...r, ...patch } : r)))
  const remove = (id: string): void => setRules(rules.filter((r) => r.id !== id))
  const move = (index: number, delta: -1 | 1): void => {
    const to = index + delta
    if (to < 0 || to >= rules.length) return
    const next = [...rules]
    ;[next[index], next[to]] = [next[to]!, next[index]!]
    setRules(next)
  }
  const add = (): void =>
    setRules([...rules, { id: newRuleId(), pattern: '', color: 'red', scope: 'match', notify: false, enabled: true }])

  const preview = useMemo(() => (sample.trim() ? highlightLine(sample, compiled) : null), [sample, compiled])
  const samplePreviews = useMemo(() => SAMPLE_LOG.map((line) => ({ line, hl: enabled ? highlightLine(line, compiled) : null })), [compiled, enabled])
  const termBg = theme === 'light' ? '#fafbfc' : '#0b0e14'

  return (
    <div className="@container space-y-4">
      <SettingsCard glyph="pen" title={t('hl.enable')} extra={<Switch checked={enabled} onChange={setEnabled} label={t('hl.enable')} />}>
        <p className="text-subtle text-[11px] leading-relaxed">{t('hl.hint')}</p>
        <p className="text-subtle mt-1 text-[11px] leading-relaxed">{t('hl.notifyHint')}</p>
      </SettingsCard>

      <SettingsCard
        glyph="star"
        title={t('hl.presets')}
        sub={t('hl.presetsSub')}
        className={enabled ? '' : 'pointer-events-none opacity-50'}
      >
        <div className="grid grid-cols-2 gap-2 @3xl:grid-cols-4">
          {HIGHLIGHT_PRESET_IDS.map((id) => {
            const on = activePreset === id
            return (
              <button
                key={id}
                type="button"
                onClick={() => pickPreset(id)}
                aria-pressed={on}
                className={`flex items-start gap-2.5 rounded-lg border p-2.5 text-left transition-colors ${choiceCls(on)}`}
              >
                <span className="min-w-0 flex-1">
                  <span className="text-content block text-sm font-medium">{t(PRESET_KEY[id])}</span>
                  <span className="text-subtle block text-[11px] leading-snug">{t(PRESET_DESC_KEY[id])}</span>
                </span>
                <RadioDot on={on} />
              </button>
            )
          })}
        </div>
      </SettingsCard>

      <div className={`grid gap-4 @5xl:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)] ${enabled ? '' : 'pointer-events-none opacity-50'}`}>
        <SettingsCard
          glyph="list"
          title={t('hl.rules')}
          sub={t('hl.orderHint')}
        >
          <div className="space-y-2">
            {rules.map((rule, i) => {
              const problem = checkHighlightPattern(rule.pattern)
              const c = highlightColors(theme, rule.color)
              return (
                <div key={rule.id} className={`border-edge bg-app/30 rounded-lg border p-2.5 ${rule.enabled ? '' : 'opacity-60'}`}>
                  <div className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={rule.enabled}
                      onChange={(e) => update(rule.id, { enabled: e.target.checked })}
                      title={t('hl.enabledTitle')}
                      className="accent-accent size-4 shrink-0"
                    />
                    <TextInput
                      value={rule.pattern}
                      spellCheck={false}
                      onChange={(e) => update(rule.id, { pattern: e.target.value })}
                      placeholder={t('hl.patternPh')}
                      className={`!font-mono !text-xs ${problem && rule.pattern !== '' ? '!border-danger/60' : ''}`}
                    />
                    <button
                      type="button"
                      onClick={() => move(i, -1)}
                      disabled={i === 0}
                      className="text-subtle hover:bg-hover hover:text-content grid size-7 shrink-0 place-items-center rounded-md disabled:opacity-30"
                      title={t('hl.moveUp')}
                      aria-label={t('hl.moveUp')}
                    >
                      <MonGlyph id="up" size={14} />
                    </button>
                    <button
                      type="button"
                      onClick={() => move(i, 1)}
                      disabled={i === rules.length - 1}
                      className="text-subtle hover:bg-hover hover:text-content grid size-7 shrink-0 place-items-center rounded-md disabled:opacity-30"
                      title={t('hl.moveDown')}
                      aria-label={t('hl.moveDown')}
                    >
                      <MonGlyph id="down" size={14} />
                    </button>
                    <button
                      type="button"
                      onClick={() => remove(rule.id)}
                      className="text-subtle hover:text-danger hover:bg-danger/10 grid size-7 shrink-0 place-items-center rounded-md"
                      title={t('hl.remove')}
                      aria-label={t('hl.remove')}
                    >
                      <MonGlyph id="trash" size={14} />
                    </button>
                  </div>
                  {problem && rule.pattern !== '' && <p className="text-danger mt-1 pl-6 text-[11px]">{t(PROBLEM_KEY[problem])}</p>}

                  <div className="mt-2 flex flex-wrap items-center gap-2 pl-6">
                    {/* Mẫu màu vẽ đúng màu sẽ tô trên terminal, theo theme đang dùng */}
                    <div className="flex items-center gap-1" role="radiogroup" aria-label={t('hl.colorLabel')}>
                      {HIGHLIGHT_COLORS.map((color) => {
                        const cc = highlightColors(theme, color)
                        return (
                          <button
                            key={color}
                            type="button"
                            role="radio"
                            aria-checked={rule.color === color}
                            title={t(COLOR_KEY[color])}
                            onClick={() => update(rule.id, { color })}
                            className={`rounded-md px-1.5 py-0.5 font-mono text-[10px] ${
                              rule.color === color ? 'ring-accent ring-2 ring-offset-1 ring-offset-transparent' : 'opacity-60 hover:opacity-100'
                            }`}
                            style={{ backgroundColor: cc.bg, color: cc.fg }}
                          >
                            Aa
                          </button>
                        )
                      })}
                    </div>
                    <Select
                      value={rule.scope}
                      onChange={(e) => update(rule.id, { scope: e.target.value === 'line' ? 'line' : 'match' })}
                      className="!w-auto !py-0.5 !text-xs"
                    >
                      <option value="match">{t('hl.scope.match')}</option>
                      <option value="line">{t('hl.scope.line')}</option>
                    </Select>
                    <label className="text-muted flex cursor-pointer items-center gap-1.5 text-xs" title={t('hl.notifyTitle')}>
                      <Switch checked={rule.notify} onChange={(v) => update(rule.id, { notify: v })} label={t('hl.notify')} />
                      {t('hl.notify')}
                    </label>
                    <div className="flex-1" />
                    <span
                      className="rounded px-1.5 py-0.5 font-mono text-[10px]"
                      style={rule.scope === 'line' ? { backgroundColor: c.lineBg } : { backgroundColor: c.bg, color: c.fg }}
                    >
                      {t('hl.sampleChip')}
                    </span>
                  </div>
                </div>
              )
            })}
            {rules.length === 0 && <p className="text-subtle py-3 text-center text-xs">{t('hl.empty')}</p>}
            <button
              type="button"
              onClick={add}
              disabled={rules.length >= MAX_HIGHLIGHT_RULES}
              className="ui-tbtn border-accent/40 text-accent hover:bg-accent-soft/40 flex w-full items-center justify-center gap-1.5 rounded-lg border border-dashed px-2 py-2 text-xs font-medium disabled:opacity-40"
            >
              <MonGlyph id="plus" size={13} />
              {t('hl.add')}
            </button>
          </div>
        </SettingsCard>

        <div className="min-w-0 space-y-4">
          <SettingsCard glyph="term" title={t('hl.livePreview')} sub={t('hl.livePreviewSub')}>
            {/* Log mẫu chạy qua đúng hàm tô màu của terminal với các mẫu hiện tại */}
            <div className="border-edge-strong overflow-hidden rounded-lg border">
              <div className="border-edge bg-panel flex h-7 items-center gap-1.5 border-b px-3">
                <span className="bg-danger size-2 rounded-full" />
                <span className="bg-warning size-2 rounded-full" />
                <span className="bg-success size-2 rounded-full" />
              </div>
              <div className="space-y-0.5 overflow-x-auto p-3 font-mono text-[11px]" style={{ backgroundColor: termBg }}>
                <div style={{ color: theme === 'light' ? '#22262d' : '#cdd6f4' }}>
                  <span className="text-success">deploy@app-01</span>:~$ tail -f /var/log/app.log
                </div>
                {samplePreviews.map((p) => (
                  <HighlightPreview key={p.line} text={p.line} theme={theme} preview={p.hl} bare />
                ))}
              </div>
            </div>
          </SettingsCard>

          {/* Ô thử: dán một dòng log thật để xem mẫu nào khớp */}
          <SettingsCard glyph="play" title={t('hl.test')} sub={t('hl.testPh')}>
            <TextInput
              value={sample}
              spellCheck={false}
              data-probe
              onChange={(e) => setSample(e.target.value)}
              placeholder={t('hl.testPh')}
              className="!font-mono !text-xs"
            />
            {sample.trim() !== '' && (
              <div className="mt-2">
                <HighlightPreview text={sample} theme={theme} preview={preview} />
                <p
                  className={`mt-2 flex items-center gap-2 rounded-lg border px-3 py-2 text-[11px] ${
                    preview === null
                      ? 'border-edge text-subtle'
                      : preview.triggered.length > 0
                        ? 'border-danger/40 bg-danger/10 text-danger'
                        : 'border-success/40 bg-success/10 text-success'
                  }`}
                >
                  <MonGlyph id={preview !== null && preview.triggered.length > 0 ? 'warn' : 'info'} size={14} />
                  {preview === null
                    ? t('hl.testNone')
                    : preview.triggered.length > 0
                      ? t('hl.testNotify', { list: preview.triggered.map((r) => r.pattern).join(', ') })
                      : t('hl.testNoNotify')}
                </p>
              </div>
            )}
          </SettingsCard>
        </div>
      </div>

      {/* Ghi đè danh sách đang tự sửa là mất dữ liệu — hỏi trước */}
      {pendingPreset && (
        <ConfirmModal
          title={t('hl.presetConfirmTitle')}
          message={t('hl.presetConfirmMsg', { n: rules.length, name: t(PRESET_KEY[pendingPreset]) })}
          confirmLabel={t('hl.presetApply')}
          onCancel={() => setPendingPreset(null)}
          onConfirm={() => {
            setRules(highlightPresetRules(pendingPreset))
            setPendingPreset(null)
          }}
        />
      )}
    </div>
  )
}

/** Dòng thử vẽ bằng đúng màu terminal sẽ dùng. */
function HighlightPreview({
  text,
  theme,
  preview,
  bare = false
}: {
  text: string
  theme: 'dark' | 'light'
  preview: ReturnType<typeof highlightLine>
  /** Một dòng trong khung terminal mẫu: không viền, không đệm riêng. */
  bare?: boolean
}) {
  const parts: Array<{ text: string; color: HighlightColor | null }> = []
  let last = 0
  for (const span of preview?.spans ?? []) {
    if (span.start > last) parts.push({ text: text.slice(last, span.start), color: null })
    parts.push({ text: text.slice(span.start, span.end), color: span.color })
    last = span.end
  }
  if (last < text.length) parts.push({ text: text.slice(last), color: null })
  const lineBg = preview?.lineColor ? highlightColors(theme, preview.lineColor).lineBg : undefined
  return (
    // Màu nền/chữ lấy đúng của terminal (theme.ts) để ô thử trông như chính terminal
    <div
      className={bare ? 'whitespace-pre' : 'border-edge overflow-x-auto rounded-lg border px-2 py-1.5 font-mono text-xs whitespace-pre'}
      style={{
        backgroundColor: lineBg ?? (bare ? undefined : theme === 'light' ? '#fafbfc' : '#0b0e14'),
        color: theme === 'light' ? '#22262d' : '#cdd6f4'
      }}
    >
      {parts.map((p, i) =>
        p.color ? (
          <span key={i} style={{ backgroundColor: highlightColors(theme, p.color).bg, color: highlightColors(theme, p.color).fg }}>
            {p.text}
          </span>
        ) : (
          <span key={i}>{p.text}</span>
        )
      )}
    </div>
  )
}
