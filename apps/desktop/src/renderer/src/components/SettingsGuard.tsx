import { useRef, useState } from 'react'
import { parseGuardPatternList } from '@infra/shared'
import { useT } from '../i18n'
import { DEFAULT_GUARD_PATTERNS, matchGuard } from '../lib/commandGuard'
import { useSettingsStore } from '../stores/settings'
import { useToastsStore } from '../stores/toasts'
import { MonGlyph } from './MonitorGlyphs'
import { SettingsCard, Switch } from './SettingsParts'
import { ConfirmModal, TextInput } from './ui'

/** Cài đặt → Bảo vệ lệnh nhạy cảm: bật/tắt, danh sách mẫu (có số dòng) và ô thử một lệnh. */
export function SettingsGuard() {
  const t = useT()
  const { commandGuardEnabled, commandGuardPatterns, setCommandGuardEnabled, setCommandGuardPatterns } = useSettingsStore()
  // Text thô (mỗi dòng 1 mẫu) — giữ tách store để user gõ dòng trống tạm thời được
  const [guardText, setGuardText] = useState(commandGuardPatterns.join('\n'))
  const [probe, setProbe] = useState('')
  const gutterRef = useRef<HTMLDivElement>(null)
  const push = useToastsStore((s) => s.push)
  /** Danh sách đọc từ clipboard, đang chờ xác nhận thay cho danh sách hiện tại. */
  const [pasted, setPasted] = useState<string[] | null>(null)

  const copyList = (): void => {
    void navigator.clipboard
      .writeText(commandGuardPatterns.join('\n'))
      .then(() => push(t('settings.cmdGuardCopied', { n: commandGuardPatterns.length }), 'info'))
      .catch(() => push(t('settings.cmdGuardClipboardError')))
  }
  const pasteList = (): void => {
    void navigator.clipboard
      .readText()
      .then((text) => {
        const list = parseGuardPatternList(text)
        if (list.length === 0) push(t('settings.cmdGuardPasteEmpty'))
        else setPasted(list)
      })
      .catch(() => push(t('settings.cmdGuardClipboardError')))
  }

  const applyGuardText = (text: string): void => {
    setGuardText(text)
    setCommandGuardPatterns(text.split('\n').map((s) => s.trim()).filter(Boolean))
  }
  const resetGuard = (): void => {
    setGuardText(DEFAULT_GUARD_PATTERNS.join('\n'))
    setCommandGuardPatterns([...DEFAULT_GUARD_PATTERNS])
  }

  const lineCount = Math.max(1, guardText.split('\n').length)
  // Ô thử dùng đúng hàm terminal gọi khi bấm Enter, nên kết quả ở đây là kết quả thật
  const hit = probe.trim() ? matchGuard(probe, commandGuardPatterns) : null

  return (
    <div className="@container">
      <div className="grid gap-4 @4xl:grid-cols-[minmax(0,1fr)_minmax(0,1.5fr)]">
        <div className="min-w-0 space-y-4">
          <SettingsCard
            glyph="shield"
            title={t('settings.cmdGuardEnable')}
            extra={<Switch checked={commandGuardEnabled} onChange={setCommandGuardEnabled} label={t('settings.cmdGuardEnable')} />}
          >
            <p className="text-subtle text-[11px] leading-relaxed">{t('settings.cmdGuardHint')}</p>
          </SettingsCard>

          <SettingsCard glyph="play" title={t('settings.cmdGuardTest')} sub={t('settings.cmdGuardTestSub')}>
            <div className="relative">
              <span className="text-accent pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 font-mono text-xs">&gt;</span>
              <TextInput
                value={probe}
                spellCheck={false}
                data-probe
                  onChange={(e) => setProbe(e.target.value)}
                placeholder={t('settings.cmdGuardTestPh')}
                className="!pl-6 !font-mono !text-xs"
              />
            </div>
            {probe.trim() !== '' &&
              (!commandGuardEnabled ? (
                <p className="border-edge bg-app/40 text-subtle mt-2 rounded-lg border px-3 py-2 text-[11px]">{t('settings.cmdGuardTestOff')}</p>
              ) : hit ? (
                <div className="border-warning/50 bg-warning/10 mt-2 flex items-start gap-2.5 rounded-lg border px-3 py-2">
                  <MonGlyph id="warn" size={16} className="text-warning mt-0.5" />
                  <div className="min-w-0">
                    <p className="text-warning text-sm font-medium">{t('settings.cmdGuardTestHit')}</p>
                    <p className="text-subtle text-[11px]">
                      {t('settings.cmdGuardTestPattern')} <code className="text-content font-mono">{hit}</code>
                    </p>
                  </div>
                </div>
              ) : (
                <div className="border-success/40 bg-success/10 mt-2 flex items-center gap-2.5 rounded-lg border px-3 py-2">
                  <MonGlyph id="check" size={16} className="text-success" />
                  <p className="text-success text-sm">{t('settings.cmdGuardTestPass')}</p>
                </div>
              ))}
          </SettingsCard>
        </div>

        <SettingsCard
          glyph="list"
          title={t('settings.cmdGuardPatterns')}
          sub={t('settings.cmdGuardPatternsSub', { n: commandGuardPatterns.length })}
          extra={
            <div className="flex shrink-0 flex-wrap justify-end gap-1.5">
            <button type="button" onClick={copyList} title={t('settings.cmdGuardCopyTitle')} className="ui-tbtn border-edge text-muted hover:bg-hover hover:text-content flex shrink-0 items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs">
              <MonGlyph id="copy" size={12} />
              {t('settings.cmdGuardCopy')}
            </button>
            <button type="button" onClick={pasteList} title={t('settings.cmdGuardPasteTitle')} className="ui-tbtn border-edge text-muted hover:bg-hover hover:text-content flex shrink-0 items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs">
              <MonGlyph id="download" size={12} />
              {t('settings.cmdGuardPaste')}
            </button>
            <button
              type="button"
              onClick={resetGuard}
              className="ui-tbtn border-edge text-muted hover:bg-hover hover:text-content flex shrink-0 items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs"
            >
              <MonGlyph id="refresh" size={12} />
              {t('settings.cmdGuardReset')}
            </button>
            </div>
          }
        >
          <div className={commandGuardEnabled ? '' : 'opacity-60'}>
            {/* Ô soạn có số dòng: cột số cuộn theo ô chữ, mỗi dòng là một mẫu */}
            <div className="ui-field border-edge-strong bg-input flex h-80 overflow-hidden rounded-lg border font-mono text-xs leading-5">
              <div
                ref={gutterRef}
                aria-hidden
                className="border-edge text-subtle shrink-0 overflow-hidden border-r px-2 py-2 text-right tabular-nums select-none"
              >
                {Array.from({ length: lineCount }, (_, i) => (
                  <div key={i}>{i + 1}</div>
                ))}
              </div>
              <textarea
                spellCheck={false}
                value={guardText}
                onChange={(e) => applyGuardText(e.target.value)}
                onScroll={(e) => {
                  if (gutterRef.current) gutterRef.current.scrollTop = e.currentTarget.scrollTop
                }}
                aria-label={t('settings.cmdGuardPatterns')}
                className="text-content min-w-0 flex-1 resize-none bg-transparent px-3 py-2 whitespace-pre outline-none"
              />
            </div>
            <p className="text-subtle mt-2 flex items-start gap-2 text-[11px] leading-relaxed">
              <MonGlyph id="info" size={14} className="text-accent mt-px" />
              {t('settings.cmdGuardPatternsHint')}
            </p>
          </div>
        </SettingsCard>
      </div>

      {/* Dán là THAY cả danh sách — hỏi trước, nói rõ số mẫu trước và sau */}
      {pasted && (
        <ConfirmModal
          title={t('settings.cmdGuardPasteTitle')}
          message={t('settings.cmdGuardPasteConfirm', { from: commandGuardPatterns.length, to: pasted.length })}
          confirmLabel={t('settings.cmdGuardPaste')}
          onCancel={() => setPasted(null)}
          onConfirm={() => {
            applyGuardText(pasted.join('\n'))
            setPasted(null)
          }}
        />
      )}
    </div>
  )
}
