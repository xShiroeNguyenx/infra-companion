import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { normalizeHostTags, type AuthType, type HostDto, type HostInput, type HostProtocol, type HostTestResult, type LoginStep, type SerialPortInfo } from '@infra/shared'
import { useDataStore } from '../stores/data'
import { errorMessage } from '../stores/toasts'
import { envToText, textToEnv } from '../lib/env'
import { Button, ConfirmModal, Modal, Select, TextArea, TextInput } from './ui'
import { HeaderWave } from './HeaderWave'
import { MonGlyph, type MonGlyphId } from './MonitorGlyphs'
import { PanelGlyph, type PanelGlyphId } from './workbench/PanelGlyph'
import { Switch } from './SettingsParts'
import { RevealSecretModal } from './RevealSecretModal'
import { CopyIdModal } from './CopyIdModal'
import { HostTestNote } from './HostTestNote'
import { HostTagField, withDraftTag } from './HostTags'
import { useT } from '../i18n'

const NEW_GROUP = '__new__'
// Sentinel trong dropdown SSH key: chọn nó thì mở panel sinh/import key ngay trong form —
// người ta hay quên tạo key TRƯỚC khi thêm host, bắt họ đóng form đi mở mục Keys là mất công nhập lại.
const NEW_KEY = '__newkey__'
const BAUD_RATES = [9600, 19200, 38400, 57600, 115200, 230400]
const DEFAULT_PORT: Record<HostProtocol, number> = { ssh: 22, telnet: 23, serial: 115200, vnc: 5900, rdp: 3389 }

const FORM_ID = 'host-editor-form'

/** Các khối của form — menu trái chỉ tới chúng. */
type SectionId = 'basic' | 'advanced' | 'jump' | 'env' | 'startup'

const PROTOCOLS: ReadonlyArray<{ value: HostProtocol; label: string; glyph: PanelGlyphId }> = [
  { value: 'ssh', label: 'SSH', glyph: 'terminal' },
  { value: 'telnet', label: 'Telnet', glyph: 'network' },
  { value: 'serial', label: 'Serial', glyph: 'socks' },
  { value: 'vnc', label: 'VNC', glyph: 'system' },
  { value: 'rdp', label: 'RDP', glyph: 'window' }
]

/** Mẫu cho flow: ssh vào A → su sang user khác → ssh tiếp sang B. */
const SU_SSH_TEMPLATE: LoginStep[] = [
  { expect: '', send: 'su - <user>', secret: false },
  { expect: 'assword', send: '', secret: true },
  { expect: '$', send: 'ssh <user>@<server-B>', secret: false }
]

export function HostEditorModal({
  host,
  duplicate = false,
  prefill = false,
  defaultGroupId = null,
  defaultProtocol = 'ssh',
  onClose
}: {
  host: HostDto | null
  /** Nhân bản: dùng host làm mẫu nhưng lưu thành host MỚI (bỏ id). */
  duplicate?: boolean
  /** `host` là BẢN NHÁP cho host mới (vd IP lạ phát hiện trên sơ đồ hạ tầng): tạo mới, giữ nguyên nhãn. */
  prefill?: boolean
  /** Nhóm chọn sẵn khi tạo host MỚI (bấm "+ Host" từ trong trang một nhóm). Bỏ qua khi sửa. */
  defaultGroupId?: string | null
  /** Giao thức chọn sẵn khi tạo host MỚI (menu ▾ cạnh "Thêm máy chủ"). Bỏ qua khi sửa/nhân bản. */
  defaultProtocol?: HostProtocol
  onClose: () => void
}) {
  const t = useT()
  const { hosts, groups, keys, snippets, saveHost, deleteHost, saveGroup, generateKey, importKey } = useDataStore()
  // isEdit = đang sửa host có sẵn. Nhân bản tuy có `host` mẫu nhưng vẫn là tạo mới.
  const isEdit = host !== null && !duplicate && !prefill
  const [protocol, setProtocol] = useState<HostProtocol>(host?.protocol ?? defaultProtocol)
  const [label, setLabel] = useState(duplicate && host ? `${host.label} (copy)` : (host?.label ?? ''))
  const [hostname, setHostname] = useState(host?.hostname ?? '')
  const [port, setPort] = useState(String(host?.port ?? DEFAULT_PORT[defaultProtocol]))
  const [serialPorts, setSerialPorts] = useState<SerialPortInfo[]>([])
  const [username, setUsername] = useState(host?.username ?? '')
  const [authType, setAuthType] = useState<'' | AuthType>(host?.authType ?? '')
  const [password, setPassword] = useState('')
  const [clearPassword, setClearPassword] = useState(false)
  /** Đang mở hộp thoại xem lại mật khẩu đã lưu (bắt nhập lại master password). */
  const [revealing, setRevealing] = useState(false)
  /** F43 — đang mở hộp thoại đẩy public key lên host. */
  const [copyingId, setCopyingId] = useState(false)
  const [keyId, setKeyId] = useState(host?.keyId ?? '')
  // Panel thêm key inline (hiện khi keyId === NEW_KEY)
  const [keyMode, setKeyMode] = useState<'generate' | 'import'>('generate')
  const [newKeyLabel, setNewKeyLabel] = useState('')
  const [newKeyPrivate, setNewKeyPrivate] = useState('')
  const [newKeyPassphrase, setNewKeyPassphrase] = useState('')
  const [keyBusy, setKeyBusy] = useState(false)
  const [secretRef, setSecretRef] = useState(host?.secretRef ?? '')
  const [groupId, setGroupId] = useState(host?.groupId ?? defaultGroupId ?? '')
  const [newGroupName, setNewGroupName] = useState('')
  const [notes, setNotes] = useState(host?.notes ?? '')
  const [tags, setTags] = useState<string[]>(() => normalizeHostTags(host?.tags))
  /** Chữ đang gõ dở ở ô Nhãn — bấm Lưu thì cũng thành nhãn. */
  const [tagDraft, setTagDraft] = useState('')
  const [jumpChain, setJumpChain] = useState<string[]>(host?.jumpChain ?? [])
  const [jumpToAdd, setJumpToAdd] = useState('')
  const [envText, setEnvText] = useState(envToText(host?.env ?? null))
  const [startupSnippetId, setStartupSnippetId] = useState(host?.startupSnippetId ?? '')
  const [agentForward, setAgentForward] = useState(host?.agentForward ?? false)
  const [tmux, setTmux] = useState(host?.tmux ?? false)
  const [loginSteps, setLoginSteps] = useState<LoginStep[]>(host?.loginSteps ?? [])
  // F41 TOTP: seed thật không bao giờ về renderer — input trống + hasTotp = giữ nguyên
  const [totpSecret, setTotpSecret] = useState('')
  const [clearTotp, setClearTotp] = useState(false)
  const hasTotp = isEdit && (host?.hasTotp ?? false)
  // Khối phụ nào đã có giá trị thì mở sẵn khi sửa host, để không giấu cấu hình đang chạy
  const [open, setOpen] = useState<Record<'advanced' | 'jump' | 'env', boolean>>(() => ({
    advanced: Boolean(host && (host.agentForward || host.tmux || host.hasTotp || host.loginSteps?.length)),
    jump: Boolean(host?.jumpChain?.length),
    env: Boolean(host?.env && Object.keys(host.env).length > 0)
  }))
  const [active, setActive] = useState<SectionId>('basic')
  const paneRef = useRef<HTMLDivElement>(null)
  const jumpSelectRef = useRef<HTMLSelectElement>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [testing, setTesting] = useState(false)
  const [testResult, setTestResult] = useState<HostTestResult | null>(null)
  /** Tăng mỗi lần thử và mỗi lần sửa form: kết quả về muộn của thông tin CŨ thì bỏ. */
  const testSeq = useRef(0)

  const hostLabel = (id: string): string => hosts.find((h) => h.id === id)?.label ?? t('host.deleted')
  const jumpCandidates = hosts.filter((h) => h.id !== host?.id && !jumpChain.includes(h.id))
  const isSsh = protocol === 'ssh'
  const isSerial = protocol === 'serial'
  const isRemoteDesktop = protocol === 'vnc' || protocol === 'rdp'
  // key+password = MFA (server đòi cả key lẫn password) → dùng CHUNG cả 2 field key + password
  const usesKey = authType === 'key' || authType === 'key+password'
  const usesPassword = authType === 'password' || authType === 'key+password'

  // Nạp danh sách cổng serial khi chọn protocol serial
  useEffect(() => {
    if (protocol === 'serial') void window.infra.serial.listPorts().then(setSerialPorts)
  }, [protocol])

  // Tạo key ngay trong form rồi tự chọn nó (panel tự đóng vì keyId đổi khỏi NEW_KEY).
  // Lỗi sinh/import đã được store toast — ở đây chỉ cần giữ nguyên panel cho user sửa.
  const addKey = async (): Promise<void> => {
    const label = newKeyLabel.trim()
    if (!label || (keyMode === 'import' && !newKeyPrivate.trim())) return
    setKeyBusy(true)
    const created =
      keyMode === 'generate'
        ? await generateKey(label)
        : await importKey({ label, privateKey: newKeyPrivate, passphrase: newKeyPassphrase || undefined })
    setKeyBusy(false)
    if (created) {
      setKeyId(created.id)
      setNewKeyLabel('')
      setNewKeyPrivate('')
      setNewKeyPassphrase('')
    }
  }

  // Enter trong ô của panel key = tạo key, KHÔNG submit form host (form đang giữ keyId sentinel)
  const keyPanelEnter = (e: KeyboardEvent): void => {
    if (e.key === 'Enter') {
      e.preventDefault()
      void addKey()
    }
  }

  const changeProtocol = (next: HostProtocol): void => {
    setProtocol(next)
    // đổi port mặc định nếu user chưa nhập gì khác thường
    const cur = Number(port)
    if (Object.values(DEFAULT_PORT).includes(cur) || !port) setPort(String(DEFAULT_PORT[next]))
  }

  // Sửa bất kỳ ô nào ảnh hưởng tới việc nối thì kết quả thử trước đó không còn đúng nữa → bỏ đi
  useEffect(() => {
    testSeq.current += 1
    setTesting(false)
    setTestResult(null)
  }, [protocol, hostname, port, username, authType, password, clearPassword, keyId, secretRef, groupId, jumpChain, agentForward, loginSteps])

  /** Kiểm form rồi dựng dữ liệu host (dùng chung cho Lưu và Thử kết nối). Sai thì báo lỗi và trả null. */
  const buildInput = (finalGroupId: string | null): HostInput | null => {
    const fail = (message: string): null => {
      setError(message)
      return null
    }
    setError(null)
    if (!hostname.trim()) return fail(isSerial ? t('host.errCom') : t('host.errHostname'))
    const portNum = Number(port)
    if (isSerial) {
      if (!Number.isInteger(portNum) || portNum < 50) return fail(t('host.errBaud'))
    } else if (!Number.isInteger(portNum) || portNum < 1 || portNum > 65_535) {
      return fail(t('host.errPort'))
    }
    // NEW_KEY = panel thêm key đang mở dở — nhắc hoàn tất thay vì lưu host với keyId sentinel
    if (isSsh && usesKey && keyId === NEW_KEY) return fail(t('host.errKeyPending'))
    if (isSsh && usesKey && !keyId) return fail(t('host.errKey'))
    if (isSsh && authType === 'secret' && !secretRef.trim()) return fail(t('host.errSecret'))
    // TOTP seed: chuẩn hoá (bỏ space/gạch/=, viết hoa) rồi validate base32 — duplicate tối giản
    // từ core (import @infra/core vào renderer kéo ssh2 vỡ bundle)
    const normalizedTotp = totpSecret.replace(/[\s-]/g, '').replace(/=+$/, '').toUpperCase()
    if (isSsh && normalizedTotp && !/^[A-Z2-7]{8,}$/.test(normalizedTotp)) return fail(t('host.errTotp'))

    const sshOnly = isSsh
    return {
      id: isEdit ? host!.id : undefined,
      groupId: finalGroupId,
      protocol,
      label: label.trim() || `${username || 'host'}@${hostname}`,
      hostname: hostname.trim(),
      port: portNum,
      username: isSsh || protocol === 'rdp' ? username.trim() || null : null,
      authType: sshOnly ? authType || null : null,
      keyId: sshOnly && usesKey ? keyId : null,
      secretRef: sshOnly && authType === 'secret' ? secretRef.trim() : null,
      // undefined = giữ nguyên password cũ; null = xoá; string = đặt mới
      password: sshOnly ? (clearPassword ? null : password ? password : undefined) : null,
      // vnc/rdp cũng dùng jumpChain để xuyên gate (chỉ SSH hop, đích là VNC/RDP)
      jumpChain: (isSsh || isRemoteDesktop) && jumpChain.length > 0 ? jumpChain : null,
      env: sshOnly ? textToEnv(envText) : null,
      startupSnippetId: sshOnly ? startupSnippetId || null : null,
      agentForward: sshOnly ? agentForward : false,
      tmux: sshOnly ? tmux : false,
      notes: notes.trim() || null,
      tags: withDraftTag(tags, tagDraft),
      // undefined = giữ nguyên seed cũ; null = xoá; string = đặt mới (đã chuẩn hoá base32)
      totpSecret: sshOnly ? (clearTotp ? null : normalizedTotp || undefined) : null,
      loginSteps: sshOnly && loginSteps.filter((s) => s.send || s.secret).length > 0 ? loginSteps : null
    }
  }

  const submit = async (): Promise<void> => {
    const input = buildInput(groupId && groupId !== NEW_GROUP ? groupId : null)
    if (!input) return
    setBusy(true)
    if (groupId === NEW_GROUP) {
      if (!newGroupName.trim()) {
        setBusy(false)
        return setError(t('host.errGroupName'))
      }
      const group = await saveGroup({ name: newGroupName.trim() })
      if (!group) return setBusy(false)
      input.groupId = group.id
    }
    const ok = await saveHost(input)
    setBusy(false)
    if (ok) onClose()
  }

  /** Nối thử bằng thông tin đang gõ rồi đóng ngay; không lưu gì. Nhóm chưa tạo thì chưa có gì để kế thừa. */
  const testConnection = async (): Promise<void> => {
    const input = buildInput(groupId && groupId !== NEW_GROUP ? groupId : null)
    if (!input) return
    const seq = ++testSeq.current
    setTesting(true)
    setTestResult(null)
    try {
      const result = await window.infra.data.testHost(input)
      if (seq === testSeq.current) setTestResult(result)
    } catch (err) {
      if (seq === testSeq.current) setTestResult({ ok: false, kind: 'login', ms: 0, via: [], loginSteps: 0, error: { code: 'other', detail: errorMessage(err) } })
    } finally {
      if (seq === testSeq.current) setTesting(false)
    }
  }

  // ── Bố cục: menu trái chỉ tới từng khối, khối phụ gập/mở được ─────────────────────────────
  // Khối nào hiện tuỳ giao thức (giống trước): SSH có đủ; VNC/RDP chỉ có jump host (đi xuyên gate);
  // Telnet / Serial chỉ có thông tin cơ bản.
  const sections: Array<{ id: SectionId; glyph: MonGlyphId; label: string }> = [
    { id: 'basic', glyph: 'info', label: t('hostEd.basic') },
    ...(isSsh ? [{ id: 'advanced' as const, glyph: 'gear' as const, label: t('hostEd.advanced') }] : []),
    ...(isSsh || isRemoteDesktop ? [{ id: 'jump' as const, glyph: 'net' as const, label: t('hostEd.jump') }] : []),
    ...(isSsh ? [{ id: 'env' as const, glyph: 'term' as const, label: t('hostEd.env') }] : []),
    ...(isSsh ? [{ id: 'startup' as const, glyph: 'play' as const, label: t('hostEd.startup') }] : [])
  ]
  const goTo = (id: SectionId): void => {
    setActive(id)
    if (id !== 'basic' && id !== 'startup') setOpen((o) => ({ ...o, [id]: true }))
    // Cuộn trong khung bên phải bằng scrollTo — scrollIntoView sẽ cuộn cả các khung cha
    // (kể cả khung overflow:hidden) và làm lệch cả hộp thoại.
    requestAnimationFrame(() => {
      const pane = paneRef.current
      const el = pane?.querySelector<HTMLElement>(`[data-section="${id}"]`)
      if (pane && el) pane.scrollTo({ top: el.offsetTop - pane.offsetTop - 4, behavior: 'smooth' })
    })
  }
  const toggle = (id: 'advanced' | 'jump' | 'env'): void => setOpen((o) => ({ ...o, [id]: !o[id] }))
  // Mục đang sáng ở menu trái đi theo vị trí cuộn
  const onPaneScroll = (): void => {
    const pane = paneRef.current
    if (!pane) return
    let current: SectionId = 'basic'
    for (const s of sections) {
      const el = pane.querySelector<HTMLElement>(`[data-section="${s.id}"]`)
      if (el && el.offsetTop - pane.offsetTop - pane.scrollTop <= 24) current = s.id
    }
    if (pane.scrollTop + pane.clientHeight >= pane.scrollHeight - 2) current = sections[sections.length - 1]!.id
    setActive(current)
  }

  const moveJump = (index: number, delta: -1 | 1): void =>
    setJumpChain((prev) => {
      const next = [...prev]
      const target = index + delta
      if (target < 0 || target >= next.length) return prev
      ;[next[index], next[target]] = [next[target]!, next[index]!]
      return next
    })

  const jumpEditor = (
    <div className="space-y-2">
      {jumpChain.length === 0 ? (
        <p className="text-subtle text-xs">{t('hostEd.jumpEmpty')}</p>
      ) : (
        <ol className="space-y-1.5">
          {jumpChain.map((id, index) => (
            <li key={id} className="border-edge bg-input/60 flex items-center gap-2 rounded-lg border px-2.5 py-1.5 text-xs">
              <span className="bg-accent-soft/60 text-accent grid size-5 shrink-0 place-items-center rounded-full text-[10px] font-semibold">{index + 1}</span>
              <span className="text-content min-w-0 flex-1 truncate">{hostLabel(id)}</span>
              <SmallIcon title={t('hostEd.moveUp')} disabled={index === 0} onClick={() => moveJump(index, -1)}>
                <MonGlyph id="up" size={12} />
              </SmallIcon>
              <SmallIcon title={t('hostEd.moveDown')} disabled={index === jumpChain.length - 1} onClick={() => moveJump(index, 1)}>
                <MonGlyph id="down" size={12} />
              </SmallIcon>
              <SmallIcon title={t('host.removeJump')} onClick={() => setJumpChain((prev) => prev.filter((x) => x !== id))}>
                <MonGlyph id="x" size={12} />
              </SmallIcon>
            </li>
          ))}
        </ol>
      )}
      <div className="flex gap-2">
        <select
          ref={jumpSelectRef}
          value={jumpToAdd}
          onChange={(e) => setJumpToAdd(e.target.value)}
          className="ui-field border-edge-strong bg-input text-content focus:border-accent w-full rounded-lg border px-2 py-1.5 text-xs outline-none"
        >
          <option value="">{t('host.addJump')}</option>
          {jumpCandidates.map((h) => (
            <option key={h.id} value={h.id}>
              {h.label}
            </option>
          ))}
        </select>
        <Button
          type="button"
          className="!rounded-lg !px-3 !py-1 !text-xs"
          disabled={!jumpToAdd}
          onClick={() => {
            if (jumpToAdd) {
              setJumpChain((prev) => [...prev, jumpToAdd])
              setJumpToAdd('')
            }
          }}
        >
          {t('host.add')}
        </Button>
      </div>
      {isRemoteDesktop && <p className="text-subtle text-[11px] leading-relaxed">{t('host.rdpVncTunnelNote')}</p>}
    </div>
  )

  const header = (
    <div className="flex items-center gap-4">
      <span className="ui-mon-badge-tile border-accent/40 bg-accent-soft/40 text-accent grid size-12 shrink-0 place-items-center rounded-xl border">
        <MonGlyph id="server" size={26} />
      </span>
      <div className="min-w-0">
        <div className="ui-mon-title text-content truncate text-lg leading-tight font-bold">
          {isEdit ? t('host.titleEdit') : duplicate ? t('host.titleDuplicate') : t('host.titleAdd')}
        </div>
        <div className="text-muted mt-0.5 truncate text-xs">
          {isEdit ? t('hostEd.subEdit', { label: host!.label }) : duplicate ? t('hostEd.subDuplicate') : t('hostEd.subAdd')}
        </div>
      </div>
      <HeaderWave className="!left-auto !w-1/2 right-0" />
    </div>
  )

  const footer = (
    <div className="flex flex-wrap items-center gap-3">
      {isEdit ? (
        <Button type="button" variant="danger" className="!rounded-lg" onClick={() => setConfirmDelete(true)}>
          {t('host.deleteHost')}
        </Button>
      ) : (
        <span className="text-subtle flex items-center gap-1.5 text-[11px]">
          <MonGlyph id="lock" size={13} />
          {t('hostEd.vaultNote')}
        </span>
      )}
      {error ? <p className="text-danger min-w-0 grow basis-64 text-xs">{error}</p> : <HostTestNote testing={testing} result={testResult} port={port} />}
      <div className="ml-auto flex gap-2">
        <button
          type="button"
          onClick={() => void testConnection()}
          disabled={testing || busy}
          title={t('hostTest.title')}
          className="ui-tbtn border-accent/50 text-content hover:bg-hover flex items-center gap-1.5 rounded-lg border px-4 py-2 text-sm whitespace-nowrap disabled:cursor-default disabled:opacity-60"
        >
          <MonGlyph id="bolt" size={14} className={testing ? 'text-accent animate-pulse' : 'text-accent'} />
          {testing ? t('hostTest.running') : t('hostTest.button')}
        </button>
        <button
          type="button"
          onClick={onClose}
          className="ui-tbtn border-edge text-content hover:bg-hover flex items-center gap-1.5 rounded-lg border px-4 py-2 text-sm"
        >
          <MonGlyph id="x" size={14} />
          {t('common.cancel')}
        </button>
        <button
          type="submit"
          form={FORM_ID}
          disabled={busy}
          className="bg-accent hover:bg-accent/90 flex items-center gap-1.5 rounded-lg px-4 py-2 text-sm font-medium text-white shadow-sm disabled:opacity-50"
        >
          <MonGlyph id="check" size={14} />
          {busy ? t('common.saving') : isEdit ? t('hostEd.saveEdit') : t('hostEd.saveAdd')}
        </button>
      </div>
    </div>
  )

  return (
    // closeOnBackdrop=false: form dài — click hụt ra ngoài không được làm mất dữ liệu đang nhập
    <Modal
      title={isEdit ? t('host.titleEdit') : duplicate ? t('host.titleDuplicate') : t('host.titleAdd')}
      header={header}
      footer={footer}
      width="w-[min(1100px,95vw)]"
      onClose={onClose}
      closeOnBackdrop={false}
    >
      <form
        id={FORM_ID}
        className="grid h-[min(72vh,700px)] min-h-0 grid-cols-1 gap-4 sm:grid-cols-[190px_minmax(0,1fr)]"
        onSubmit={(e) => {
          e.preventDefault()
          void submit()
        }}
      >
        {/* Menu trái */}
        <nav className="hidden flex-col gap-1 sm:flex" aria-label={t('hostEd.navLabel')}>
          {sections.map((s) => (
            <button
              key={s.id}
              type="button"
              aria-current={active === s.id ? 'true' : undefined}
              onClick={() => goTo(s.id)}
              className={`flex items-center gap-2.5 rounded-lg border px-3 py-2 text-left text-[13px] transition-colors ${
                active === s.id ? 'border-accent/60 bg-accent-soft/40 text-content font-medium' : 'text-muted hover:bg-hover hover:text-content border-transparent'
              }`}
            >
              <MonGlyph id={s.glyph} size={16} />
              <span className="min-w-0 truncate">{s.label}</span>
            </button>
          ))}
          {/* Nguồn của host: host do plugin thêm thì plugin đó được đề xuất gỡ — người dùng nên biết */}
          {isEdit && !duplicate && host?.origin && (
            <span className="text-subtle mt-auto px-1 text-[11px] leading-snug">
              {t(host.origin.kind === 'plugin' ? 'host.originPlugin' : 'host.originApi', { name: host.origin.name })}
            </span>
          )}
        </nav>

        {/* Nội dung */}
        <div ref={paneRef} onScroll={onPaneScroll} className="relative min-h-0 space-y-3 overflow-y-auto pr-1">
          <Sect id="basic" glyph="info" title={t('hostEd.basic')} sub={t('hostEd.basicSub')}>
            <div className="grid gap-x-4 gap-y-3 md:grid-cols-2">
              <Lbl label={t('host.displayName')}>
                <IconBox glyph="pen">
                  <TextInput className="!rounded-lg !pl-9" value={label} onChange={(e) => setLabel(e.target.value)} placeholder={t('host.displayNamePh')} />
                </IconBox>
              </Lbl>
              <Lbl label={t('host.group')}>
                <IconBox glyph="folder">
                  <Select className="!rounded-lg !pl-9" value={groupId} onChange={(e) => setGroupId(e.target.value)}>
                    <option value="">{t('host.noGroup')}</option>
                    {groups.map((g) => (
                      <option key={g.id} value={g.id}>
                        {g.name}
                      </option>
                    ))}
                    <option value={NEW_GROUP}>{t('host.newGroupOpt')}</option>
                  </Select>
                </IconBox>
              </Lbl>
              {groupId === NEW_GROUP && (
                <Lbl label={t('host.newGroupName')} className="md:col-start-2">
                  <TextInput className="!rounded-lg" autoFocus value={newGroupName} onChange={(e) => setNewGroupName(e.target.value)} />
                </Lbl>
              )}

              <Lbl group label={t('hostTag.field')} className="md:col-span-2">
                <HostTagField tags={tags} draft={tagDraft} groupId={groupId && groupId !== NEW_GROUP ? groupId : null} onChange={setTags} onDraft={setTagDraft} />
              </Lbl>

              <Lbl label={t('host.protocol')} required className="md:col-span-2">
                <div className="grid grid-cols-3 gap-2 sm:grid-cols-5" role="radiogroup" aria-label={t('host.protocol')}>
                  {PROTOCOLS.map((p) => (
                    <button
                      key={p.value}
                      type="button"
                      role="radio"
                      aria-checked={protocol === p.value}
                      title={p.value === 'serial' ? t('host.protoSerial') : undefined}
                      onClick={() => changeProtocol(p.value)}
                      className={`flex items-center justify-center gap-2 rounded-lg border px-3 py-2 text-sm transition-colors ${
                        protocol === p.value ? 'border-accent bg-accent-soft/40 text-content shadow-[0_0_0_1px_var(--c-accent)]' : 'border-edge text-muted hover:bg-hover hover:text-content'
                      }`}
                    >
                      <PanelGlyph id={p.glyph} size={15} />
                      {p.label}
                    </button>
                  ))}
                </div>
              </Lbl>

              {isSerial ? (
                <div className="grid grid-cols-[minmax(0,1fr)_9rem] gap-3 md:col-span-2">
                  <Lbl label={t('host.comPort')} required>
                    {serialPorts.length > 0 ? (
                      <Select className="!rounded-lg" value={hostname} onChange={(e) => setHostname(e.target.value)}>
                        <option value="">{t('host.chooseCom')}</option>
                        {serialPorts.map((p) => (
                          <option key={p.path} value={p.path}>
                            {p.path} {p.label !== p.path ? `— ${p.label}` : ''}
                          </option>
                        ))}
                        {hostname && !serialPorts.some((p) => p.path === hostname) && <option value={hostname}>{hostname}</option>}
                      </Select>
                    ) : (
                      <TextInput className="!rounded-lg" value={hostname} onChange={(e) => setHostname(e.target.value)} placeholder={t('host.comPh')} />
                    )}
                  </Lbl>
                  <Lbl label={t('host.baud')} required>
                    <Select className="!rounded-lg" value={port} onChange={(e) => setPort(e.target.value)}>
                      {BAUD_RATES.map((b) => (
                        <option key={b} value={b}>
                          {b}
                        </option>
                      ))}
                    </Select>
                  </Lbl>
                </div>
              ) : (
                <div className="grid grid-cols-[minmax(0,1fr)_8rem] gap-3 md:col-span-2">
                  <Lbl label={t('host.hostname')} required>
                    <IconBox glyph="server">
                      <TextInput className="!rounded-lg !pl-9" autoFocus value={hostname} onChange={(e) => setHostname(e.target.value)} placeholder="203.0.113.10" />
                    </IconBox>
                  </Lbl>
                  <Lbl label={t('host.port')} required>
                    <TextInput className="!rounded-lg tabular-nums" inputMode="numeric" value={port} onChange={(e) => setPort(e.target.value)} />
                  </Lbl>
                </div>
              )}

              {(isSsh || protocol === 'rdp') && (
                <Lbl label={t('host.username')} className={isSsh ? '' : 'md:col-span-2'}>
                  <IconBox glyph="user">
                    <TextInput
                      className="!rounded-lg !pl-9"
                      value={username}
                      onChange={(e) => setUsername(e.target.value)}
                      placeholder={isSsh ? t('host.inheritGroup') : t('host.rdpUserPh')}
                    />
                  </IconBox>
                </Lbl>
              )}

              {isSsh && (
                <Lbl label={t('host.auth')}>
                  <IconBox glyph="lock">
                    <Select className="!rounded-lg !pl-9" value={authType} onChange={(e) => setAuthType(e.target.value as '' | AuthType)}>
                      <option value="">{t('host.inheritGroup')}</option>
                      <option value="password">{t('host.authPassword')}</option>
                      <option value="key">{t('auth.key')}</option>
                      <option value="key+password">{t('auth.keyPassword')}</option>
                      <option value="agent">{t('auth.agent')}</option>
                      <option value="secret">{t('host.authSecret')}</option>
                      <option value="none">{t('auth.none')}</option>
                    </Select>
                  </IconBox>
                </Lbl>
              )}

              {isSsh && authType === 'secret' && (
                <Lbl label={t('host.secretRef')} className="md:col-span-2">
                  <TextInput
                    className="!rounded-lg"
                    value={secretRef}
                    onChange={(e) => setSecretRef(e.target.value)}
                    placeholder="op://Vault/web-01/password  ·  bw://<item>  ·  vault://secret/web-01#password"
                  />
                </Lbl>
              )}

              {isSsh && authType === 'key+password' && <p className="text-subtle -mt-1 text-[11px] leading-relaxed md:col-span-2">{t('host.keyPwHint')}</p>}

              {isSsh && usesKey && (
                <div className="md:col-span-2">
                  <Lbl label={t('host.sshKey')}>
                    <IconBox glyph="lock">
                      <Select className="!rounded-lg !pl-9" value={keyId} onChange={(e) => setKeyId(e.target.value)}>
                        <option value="">{t('auth.chooseKey')}</option>
                        {keys.map((k) => (
                          <option key={k.id} value={k.id}>
                            {k.label} ({k.keyType})
                          </option>
                        ))}
                        <option value={NEW_KEY}>{t('host.newKeyOpt')}</option>
                      </Select>
                    </IconBox>
                  </Lbl>
                  {keyId === NEW_KEY && (
                    <div className="border-accent/40 bg-accent-soft/15 mt-2 space-y-2.5 rounded-lg border p-3">
                      <div className="flex gap-1.5">
                        {(['generate', 'import'] as const).map((m) => (
                          <button
                            key={m}
                            type="button"
                            aria-pressed={keyMode === m}
                            onClick={() => setKeyMode(m)}
                            className={`rounded-md border px-2.5 py-1 text-xs ${keyMode === m ? 'border-accent bg-accent text-white' : 'border-edge text-muted hover:bg-hover hover:text-content'}`}
                          >
                            {m === 'generate' ? t('host.keyModeGen') : t('host.keyModeImport')}
                          </button>
                        ))}
                      </div>
                      {keyMode === 'generate' && <p className="text-subtle text-[11px] leading-relaxed">{t('host.keyGenNote')}</p>}
                      <Lbl label={t('host.keyName')}>
                        <TextInput className="!rounded-lg" autoFocus value={newKeyLabel} onChange={(e) => setNewKeyLabel(e.target.value)} onKeyDown={keyPanelEnter} placeholder={t('host.keyNamePh')} />
                      </Lbl>
                      {keyMode === 'import' && (
                        <>
                          <Lbl label={t('host.keyPrivate')}>
                            <TextArea className="!rounded-lg" rows={4} value={newKeyPrivate} onChange={(e) => setNewKeyPrivate(e.target.value)} placeholder="-----BEGIN OPENSSH PRIVATE KEY-----" />
                          </Lbl>
                          <Lbl label={t('host.keyPassphrase')}>
                            <TextInput className="!rounded-lg" type="password" value={newKeyPassphrase} onChange={(e) => setNewKeyPassphrase(e.target.value)} onKeyDown={keyPanelEnter} />
                          </Lbl>
                        </>
                      )}
                      <div className="flex justify-end">
                        <Button
                          type="button"
                          variant="primary"
                          className="!rounded-lg !px-3 !py-1 !text-xs"
                          disabled={keyBusy || !newKeyLabel.trim() || (keyMode === 'import' && !newKeyPrivate.trim())}
                          onClick={() => void addKey()}
                        >
                          {keyBusy ? t('common.saving') : keyMode === 'generate' ? t('host.keyGenBtn') : t('host.keyImportBtn')}
                        </Button>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {isSsh && usesPassword && (
                <div className="md:col-span-2">
                  <Lbl label={isEdit && host?.hasPassword ? t('host.pwKeep') : t('host.pwAsk')}>
                    <IconBox glyph="lock">
                      <TextInput
                        className="!rounded-lg !pl-9"
                        type="password"
                        value={password}
                        onChange={(e) => {
                          setPassword(e.target.value)
                          setClearPassword(false)
                        }}
                        placeholder={isEdit && host?.hasPassword ? '••••••••' : ''}
                      />
                    </IconBox>
                  </Lbl>
                  {duplicate && host?.hasPassword && <p className="text-warning/80 mt-1 text-[11px] leading-relaxed">{t('host.pwDupNote')}</p>}
                  {isEdit && host?.hasPassword && (
                    <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2">
                      <label className="text-muted flex items-center gap-2 text-xs select-none">
                        <input type="checkbox" className="accent-accent" checked={clearPassword} onChange={(e) => setClearPassword(e.target.checked)} />
                        {t('host.pwClear')}
                      </label>
                      <div className="flex items-center gap-3">
                        {/* F43 — chỉ có nghĩa với host ĐÃ LƯU: cần nối được vào mới đẩy key lên được */}
                        <button type="button" className="text-accent text-xs hover:underline" onClick={() => setCopyingId(true)}>
                          {t('copyId.button')}
                        </button>
                        <button type="button" className="text-accent text-xs hover:underline" onClick={() => setRevealing(true)}>
                          {t('reveal.button')}
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}

              <Lbl label={t('host.notes')} className="md:col-span-2">
                <IconBox glyph="book" top>
                  <TextArea className="!rounded-lg !pl-9 font-sans !text-sm" rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder={t('host.notesPh')} />
                </IconBox>
              </Lbl>
            </div>
          </Sect>

          {isSsh && (
            <Sect id="advanced" glyph="gear" title={t('hostEd.advanced')} sub={t('hostEd.advancedSub')} open={open.advanced} onToggle={() => toggle('advanced')}>
              <div className="space-y-3">
                <ToggleRow checked={agentForward} onChange={setAgentForward} label={t('host.agentFwd')} />
                <ToggleRow checked={tmux} onChange={setTmux} label={t('host.tmux')} hint={t('host.tmuxHint')} title={t('host.tmuxTip')} />

                {/* F41 — TOTP seed 2FA: seed thật không rời main; login script điền mã bằng token {{totp}} */}
                <Lbl label={t('host.totp')}>
                  <div className="flex items-center gap-2">
                    <TextInput
                      className="!rounded-lg"
                      type="password"
                      value={totpSecret}
                      disabled={clearTotp}
                      onChange={(e) => setTotpSecret(e.target.value)}
                      placeholder={hasTotp ? t('host.totpKeep') : t('host.totpPh')}
                    />
                    {hasTotp && (
                      <label className="text-subtle flex shrink-0 items-center gap-1 text-[11px] select-none">
                        <input type="checkbox" className="accent-accent" checked={clearTotp} onChange={(e) => setClearTotp(e.target.checked)} />
                        {t('host.totpClear')}
                      </label>
                    )}
                  </div>
                  <p className="text-subtle mt-1 text-[11px] leading-relaxed">{t('host.totpHint')}</p>
                </Lbl>

                <Lbl label={t('host.loginScript')}>
                  <div className="space-y-1.5">
                    {loginSteps.map((step, index) => (
                      <div key={index} className="flex items-center gap-1.5">
                        <span className="text-subtle w-4 shrink-0 text-right text-[11px]">{index + 1}</span>
                        <input
                          value={step.expect ?? ''}
                          onChange={(e) => setLoginSteps((prev) => prev.map((s, i) => (i === index ? { ...s, expect: e.target.value } : s)))}
                          placeholder={t('host.expectPh')}
                          title={t('host.expectTip')}
                          className="ui-field border-edge-strong bg-input text-content focus:border-accent w-28 shrink-0 rounded-md border px-2 py-1 text-[12px] outline-none"
                        />
                        <input
                          type={step.secret ? 'password' : 'text'}
                          value={step.send}
                          onChange={(e) => setLoginSteps((prev) => prev.map((s, i) => (i === index ? { ...s, send: e.target.value } : s)))}
                          placeholder={step.secret ? (isEdit && host?.loginSteps?.[index]?.secret ? t('host.stepPwKeep') : t('host.stepPwAsk')) : t('host.stepSendPh')}
                          className="ui-field border-edge-strong bg-input text-content focus:border-accent min-w-0 flex-1 rounded-md border px-2 py-1 font-mono text-[12px] outline-none"
                        />
                        <label className="text-subtle flex shrink-0 items-center gap-1 text-[11px] select-none" title={t('host.secretTip')}>
                          <input
                            type="checkbox"
                            className="accent-accent"
                            checked={step.secret ?? false}
                            onChange={(e) => setLoginSteps((prev) => prev.map((s, i) => (i === index ? { ...s, secret: e.target.checked } : s)))}
                          />
                          <MonGlyph id="lock" size={12} />
                        </label>
                        <SmallIcon title={t('host.removeStep')} onClick={() => setLoginSteps((prev) => prev.filter((_, i) => i !== index))}>
                          <MonGlyph id="x" size={12} />
                        </SmallIcon>
                      </div>
                    ))}
                    <div className="flex gap-1.5">
                      <Button type="button" className="!rounded-lg !px-2.5 !py-1 !text-xs" onClick={() => setLoginSteps((prev) => [...prev, { expect: '', send: '', secret: false }])}>
                        {t('host.addStep')}
                      </Button>
                      {loginSteps.length === 0 && (
                        <Button type="button" className="!rounded-lg !px-2.5 !py-1 !text-xs" title={t('host.suTemplateTip')} onClick={() => setLoginSteps(SU_SSH_TEMPLATE.map((s) => ({ ...s })))}>
                          {t('host.suTemplate')}
                        </Button>
                      )}
                    </div>
                    {loginSteps.length > 0 && <p className="text-subtle text-[11px] leading-relaxed">{t('host.loginNote')}</p>}
                  </div>
                </Lbl>
              </div>
            </Sect>
          )}

          {(isSsh || isRemoteDesktop) && (
            <Sect
              id="jump"
              glyph="net"
              title={t('hostEd.jump')}
              sub={t('hostEd.jumpSub')}
              count={jumpChain.length}
              open={open.jump}
              onToggle={() => toggle('jump')}
              extra={
                <button
                  type="button"
                  onClick={() => {
                    setOpen((o) => ({ ...o, jump: true }))
                    requestAnimationFrame(() => jumpSelectRef.current?.focus())
                  }}
                  className="ui-tbtn border-edge text-content hover:bg-hover hidden items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs md:flex"
                >
                  <MonGlyph id="plus" size={13} />
                  {t('hostEd.jumpAdd')}
                </button>
              }
            >
              {jumpEditor}
            </Sect>
          )}

          {isSsh && (
            <Sect id="env" glyph="term" title={t('hostEd.env')} sub={t('hostEd.envSub')} count={envText.trim() ? envText.trim().split('\n').length : 0} open={open.env} onToggle={() => toggle('env')}>
              <TextArea className="!rounded-lg" rows={4} value={envText} onChange={(e) => setEnvText(e.target.value)} placeholder={'APP_ENV=production\nTZ=Asia/Ho_Chi_Minh'} />
            </Sect>
          )}

          {isSsh && (
            <Sect
              id="startup"
              glyph="play"
              title={t('hostEd.startup')}
              sub={t('hostEd.startupSub')}
              extra={
                <IconBox glyph="play" className="w-56 md:w-72">
                  <Select className="!rounded-lg !pl-9" aria-label={t('hostEd.startup')} value={startupSnippetId} onChange={(e) => setStartupSnippetId(e.target.value)}>
                    <option value="">{t('common.none')}</option>
                    {snippets.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.label}
                      </option>
                    ))}
                  </Select>
                </IconBox>
              }
            />
          )}
        </div>
      </form>

      {confirmDelete && isEdit && host && (
        <ConfirmModal
          title={t('host.deleteHost')}
          message={t('host.deleteConfirm', { label: host.label })}
          onConfirm={() => {
            setConfirmDelete(false)
            // chỉ đóng editor khi xoá thành công — thất bại thì giữ modal, lỗi đã có toast
            void deleteHost(host.id).then((ok) => {
              if (ok) onClose()
            })
          }}
          onCancel={() => setConfirmDelete(false)}
        />
      )}
      {revealing && host && <RevealSecretModal kind="host-password" id={host.id} title={host.label} onClose={() => setRevealing(false)} />}
      {copyingId && host && (
        <CopyIdModal
          host={host}
          keys={keys}
          onClose={() => setCopyingId(false)}
          onInstalled={(installedKeyId) => {
            // Chỉ đổi trong FORM — user vẫn phải bấm Lưu, và vẫn thấy trước mình sắp đổi gì
            setAuthType('key')
            setKeyId(installedKeyId)
          }}
        />
      )}
    </Modal>
  )
}

// ── Mảnh dùng trong form ─────────────────────────────────────────────────────────────────────

/** Một khối của form: đầu khối (icon + tiêu đề + mô tả + nút phụ), thân gập/mở được nếu có `onToggle`. */
function Sect({
  id,
  glyph,
  title,
  sub,
  extra,
  count,
  open = true,
  onToggle,
  children
}: {
  readonly id: SectionId
  readonly glyph: MonGlyphId
  readonly title: string
  readonly sub: string
  readonly extra?: ReactNode
  /** Số mục đã đặt (jump host, biến…) — hiện cạnh tiêu đề để thấy ngay khi khối đang gập. */
  readonly count?: number
  readonly open?: boolean
  readonly onToggle?: () => void
  readonly children?: ReactNode
}) {
  const showBody = Boolean(children) && open
  return (
    <section data-section={id} className="ui-card border-edge bg-elevated rounded-xl border">
      <header
        className={`flex items-center gap-3 px-4 py-3 ${onToggle ? 'cursor-pointer select-none' : ''}`}
        onClick={onToggle}
        role={onToggle ? 'button' : undefined}
        tabIndex={onToggle ? 0 : undefined}
        aria-expanded={onToggle ? open : undefined}
        onKeyDown={(e) => {
          if (onToggle && (e.key === 'Enter' || e.key === ' ') && e.target === e.currentTarget) {
            e.preventDefault()
            onToggle()
          }
        }}
      >
        <span className="border-accent/40 bg-accent-soft/40 text-accent grid size-9 shrink-0 place-items-center rounded-lg border">
          <MonGlyph id={glyph} size={18} />
        </span>
        <div className="min-w-0 flex-1">
          <h3 className="text-content flex items-center gap-2 text-sm font-semibold">
            {title}
            {count !== undefined && count > 0 && <span className="bg-accent-soft/60 text-accent rounded-full px-1.5 text-[10px] font-semibold tabular-nums">{count}</span>}
          </h3>
          <p className="text-subtle mt-0.5 truncate text-[11px]">{sub}</p>
        </div>
        {extra && (
          <div onClick={(e) => e.stopPropagation()} className="shrink-0">
            {extra}
          </div>
        )}
        {onToggle && (
          <span className={`text-subtle shrink-0 transition-transform ${open ? 'rotate-180' : ''}`}>
            <MonGlyph id="down" size={16} />
          </span>
        )}
      </header>
      {showBody && <div className="border-edge border-t px-4 py-3">{children}</div>}
    </section>
  )
}

/** `group`: bên trong có nhiều nút — thẻ <label> sẽ bấm hộ nút đầu tiên khi người dùng bấm vào chữ hoặc chỗ trống. */
function Lbl({
  label,
  required,
  group = false,
  className = '',
  children
}: {
  readonly label: string
  readonly required?: boolean
  readonly group?: boolean
  readonly className?: string
  readonly children: ReactNode
}) {
  const Tag = group ? 'div' : 'label'
  return (
    <Tag className={`block min-w-0 ${className}`} role={group ? 'group' : undefined} aria-label={group ? label : undefined}>
      <span className="text-muted mb-1 block text-xs font-medium">
        {label}
        {required && <span className="text-danger ml-0.5">*</span>}
      </span>
      {children}
    </Tag>
  )
}

/** Ô nhập có icon nằm trong mép trái (ô con phải có `!pl-9`). */
function IconBox({ glyph, top = false, className = '', children }: { readonly glyph: MonGlyphId; readonly top?: boolean; readonly className?: string; readonly children: ReactNode }) {
  return (
    <div className={`relative ${className}`}>
      <span className={`text-subtle pointer-events-none absolute left-3 ${top ? 'top-2.5' : 'top-1/2 -translate-y-1/2'}`}>
        <MonGlyph id={glyph} size={15} />
      </span>
      {children}
    </div>
  )
}

function ToggleRow({ checked, onChange, label, hint, title }: { readonly checked: boolean; readonly onChange: (v: boolean) => void; readonly label: string; readonly hint?: string; readonly title?: string }) {
  return (
    <div className="flex items-start gap-3" title={title}>
      <div className="min-w-0 flex-1">
        <div className="text-content text-xs">{label}</div>
        {hint && <p className="text-subtle mt-0.5 text-[11px] leading-relaxed">{hint}</p>}
      </div>
      <Switch checked={checked} onChange={onChange} label={label} />
    </div>
  )
}

function SmallIcon({ title, disabled, onClick, children }: { readonly title: string; readonly disabled?: boolean; readonly onClick: () => void; readonly children: ReactNode }) {
  return (
    <button
      type="button"
      title={title}
      aria-label={title}
      disabled={disabled}
      onClick={onClick}
      className="text-subtle hover:bg-hover hover:text-content grid size-6 shrink-0 place-items-center rounded disabled:opacity-30"
    >
      {children}
    </button>
  )
}
