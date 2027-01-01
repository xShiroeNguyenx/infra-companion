/**
 * Chuyển "login script" (các bước gõ sau khi vào gate: ssh / su / sudo + secret) thành
 * MỘT lệnh exec không tương tác chạy trên gate, để các tính năng không có tty
 * (SFTP, Bulk exec, Monitoring) tái hiện được đường đi tới máy đích bên trong.
 *
 * Mật khẩu (ssh/su/sudo) KHÔNG BAO GIỜ nằm trong lệnh: lệnh là tham số dòng lệnh của shell trên gate /
 * máy đích (và của `ssh` ở mỗi hop), nên user nào trên máy đó gõ `ps aux` cũng đọc được suốt lúc
 * lệnh chạy. Thay vào đó mỗi hàm `plan…` trả kèm danh sách mật khẩu theo đúng thứ tự máy sẽ hỏi;
 * tầng kết nối (`feedLoginPasswords`) chờ thấy dấu nhắc trên stderr rồi mới ghi mật khẩu vào stdin
 * của kênh — đúng như người gõ tay.
 */

// Shell escape: kết thúc single-quote, emit literal ', mở lại single-quote
const SH_SQ_ESC = String.raw`'\''`

/** Shell-quote bằng single-quote, an toàn với mọi ký tự trừ null byte. */
function shq(s: string): string {
  return `'${s.replaceAll("'", SH_SQ_ESC)}'`
}

/**
 * Tùy chọn SSH dùng chung cho mọi hop khi exec qua máy trung gian.
 * StrictHostKeyChecking=no: exec không có tty, không thể trả lời yes/no; dùng "no" thay vì
 * "accept-new" vì OpenSSH đời cũ không hiểu "accept-new".
 * BatchMode=yes: nếu hop yêu cầu mật khẩu tương tác thì fail nhanh thay vì treo vô hạn.
 */
const EXEC_SSH_OPTS = '-o StrictHostKeyChecking=no -o BatchMode=yes -o ConnectTimeout=10'

/**
 * SSH opts cho hop xác thực bằng password (qua askpass, xem `askpassWrapper`):
 * - PreferredAuthentications không có publickey: hop này LUÔN hỏi mật khẩu, nên app biết chắc phải
 *   chờ dấu nhắc nào. keyboard-interactive để dùng được với máy chỉ bật PAM.
 * - NumberOfPasswordPrompts=1: sai pass thì fail ngay, không thử lại cùng pass gây khoá tài khoản.
 * - ControlPath=none: gate bật ControlMaster thì ssh dùng lại kết nối có sẵn và KHÔNG hỏi mật khẩu
 *   → app chờ dấu nhắc mãi.
 * - ForwardX11=no: askpass cần biến DISPLAY (giả); không tắt thì ssh tưởng có X thật để forward.
 */
const EXEC_SSH_OPTS_PASSWORD =
  '-o StrictHostKeyChecking=no -o ConnectTimeout=10 -o PreferredAuthentications=password,keyboard-interactive -o NumberOfPasswordPrompts=1 -o ControlPath=none -o ForwardX11=no'

export type LoginStepLike = { send: string; secret?: boolean }

/** Một mật khẩu ssh/su/sudo phải nạp qua stdin, theo đúng thứ tự máy hỏi. */
export interface LoginPassword {
  /**
   * Dấu nhắc riêng app đặt cho bước sudo (`sudo -p`) và ssh (askpass) — nhận ra chính xác bước nào
   * đang hỏi.
   * `null` = bước su: su không cho đặt dấu nhắc, nhận dấu nhắc chung kiểu "Password:".
   */
  prompt: string | null
  password: string
}

/** Lệnh exec đã bọc qua login script + các mật khẩu cần nạp qua stdin (có thể rỗng). */
export interface LoginExecPlan {
  command: string
  passwords: LoginPassword[]
}

type SshAction = { kind: 'ssh'; target: string; password: string | null }

type LoginAction =
  | SshAction
  |{ kind: 'su'; user: string; password: string | null }
  | { kind: 'sudo'; user: string | null; password: string | null }

/** Lấy tên user từ phần args của lệnh su (bỏ flags như -l, -). */
function parseSuUser(args: string): string {
  const parts = args.trim().split(/\s+/).filter((p) => p && !p.startsWith('-'))
  return parts.at(-1) ?? 'root'
}

/** Lấy giá trị -u USER từ args của lệnh sudo, hoặc null nếu không có. */
function extractSudoUser(sudoArgs: string): string | null {
  return /-u\s+(\S+)/.exec(sudoArgs)?.[1] ?? null
}

/**
 * Login script có đưa phiên sang MÁY KHÁC không (tồn tại hop `ssh`)?
 *
 * Quan trọng với tunnel: nếu có, máy user THẤY trong terminal (máy sâu) KHÁC máy đầu cuối của
 * kết nối SSH (gate) → địa chỉ đích user nhập phải được hiểu THEO MÁY SÂU, không phải theo gate.
 * Chỉ có su/sudo (không ssh) thì máy sâu chính là endpoint SSH.
 */
export function loginScriptEntersAnotherHost(steps: LoginStepLike[]): boolean {
  return parseLoginActions(steps).some((action) => action.kind === 'ssh')
}

/**
 * Chuyển login steps thành danh sách actions theo đúng thứ tự.
 * Secret step ngay sau ssh/su/sudo được tiêu thụ làm password của step đó.
 */
function parseLoginActions(steps: LoginStepLike[]): LoginAction[] {
  const actions: LoginAction[] = []
  let i = 0
  while (i < steps.length) {
    const step = steps[i++]
    if (step.secret) continue // orphan secret step — bỏ qua
    const raw = step.send.trim()
    // Nếu step kế tiếp là secret → đó là password của step hiện tại
    const nextPass = i < steps.length && steps[i].secret ? steps[i++].send.trim() : null

    // sudo phải test trước su vì "sudo" bắt đầu bằng "su"
    const sudoM = /^sudo\b(.*)$/.exec(raw)
    if (sudoM) { actions.push({ kind: 'sudo', user: extractSudoUser(sudoM[1]), password: nextPass }); continue }

    const suM = /^su\b(.*)$/.exec(raw)
    if (suM) { actions.push({ kind: 'su', user: parseSuUser(suM[1]), password: nextPass }); continue }

    const sshM = /^ssh\s+(.+)$/.exec(raw)
    if (sshM) actions.push({ kind: 'ssh', target: sshM[1].trim(), password: nextPass })
  }
  return actions
}

/**
 * Dấu nhắc app đặt cho bước sudo thứ `order` (đếm từ 1 trong các bước có mật khẩu). Bắt đầu bằng
 * `[sudo]` để `stripPasswordPrompts` bóc được như dấu nhắc sudo thường; không có `%` vì sudo coi
 * `%` là ký tự thay thế.
 */
function sudoPrompt(order: number): string {
  return `[sudo] password ${order}: `
}

/**
 * Dấu nhắc của bước ssh thứ `order`, do script askpass in ra stderr. Khác su/sudo ở chỗ có xuống
 * dòng, nên không dính vào dòng stderr kế tiếp.
 */
function sshPrompt(order: number): string {
  return `[ssh] password ${order}:`
}

function promptOf(action: LoginAction, order: number): string | null {
  if (action.kind === 'sudo') return sudoPrompt(order)
  return action.kind === 'ssh' ? sshPrompt(order) : null
}

/**
 * Bộ dựng lệnh cho MỘT lần plan: gom mật khẩu ssh/su/sudo theo thứ tự thực thi.
 *
 * Thứ tự thực thi = thứ tự trong login script: action đầu là lớp bọc NGOÀI cùng nên chạy (và
 * hỏi mật khẩu) trước. Các hàm dựng lệnh đi từ trong ra ngoài, nên thứ tự được đánh trước theo
 * vị trí action rồi mới dựng.
 */
class PlanBuilder {
  private readonly order = new Map<LoginAction, number>()
  readonly passwords: LoginPassword[] = []

  constructor(actions: LoginAction[]) {
    for (const action of actions) {
      if (!action.password) continue
      const order = this.passwords.length + 1
      this.order.set(action, order)
      this.passwords.push({ prompt: promptOf(action, order), password: action.password })
    }
  }

  /** Lệnh `ssh` tới một hop; `tail` là phần đứng sau tên máy: lệnh đã quote, hoặc `-s sftp`. */
  ssh(action: SshAction, tail: string): string {
    const order = this.order.get(action)
    if (order === undefined) return `ssh ${EXEC_SSH_OPTS} ${action.target} ${tail}`
    return `${askpassWrapper(order)} ssh ${EXEC_SSH_OPTS_PASSWORD} ${action.target} ${tail}`
  }

  /** Bọc lệnh bằng một action su/sudo/ssh. */
  wrap(action: LoginAction, inner: string): string {
    if (action.kind === 'ssh') return this.ssh(action, shq(inner))
    if (action.kind === 'su') return `su ${action.user} -c ${shq(inner)}`
    const userFlag = action.user ? `-u ${action.user} ` : ''
    const order = this.order.get(action)
    // -S: đọc mật khẩu từ stdin (app ghi vào khi thấy đúng dấu nhắc này)
    if (order !== undefined) return `sudo -S -p ${shq(sudoPrompt(order))} ${userFlag}bash -c ${shq(inner)}`
    return `sudo ${userFlag}bash -c ${shq(inner)}`
  }

  plan(command: string): LoginExecPlan {
    return { command, passwords: this.passwords }
  }
}

/** Quote bằng nháy kép, mọi ký tự giữ nghĩa đen trong sh. */
function dq(s: string): string {
  return `"${s.replace(/[\\"$`]/g, '\\$&')}"`
}

/** Đầu các dòng lỗi do chính askpass in ra stderr; `describeExecFailure` nhận ra và giải thích. */
export const ASKPASS_REJECTED = 'infra-askpass: rejected: '
export const ASKPASS_NO_DIR = 'infra-askpass: no usable temp folder'

/**
 * Tiền tố cho SSH hop cần password: `<tiền tố> ssh …` chạy được trên máy KHÔNG cài thêm gì.
 *
 * ssh không đọc mật khẩu từ stdin; không có terminal thì nó gọi chương trình `SSH_ASKPASS` để hỏi
 * (bản cũ cần thêm `DISPLAY`; từ 8.4 ép được bằng `SSH_ASKPASS_REQUIRE`). Askpass thừa kế
 * stdin/stderr của ssh, nên ở đây nó chỉ là cái cầu: in dấu nhắc riêng của app ra stderr rồi đọc MỘT
 * dòng từ stdin, cùng cách app trả lời su/sudo. `read` của sh đọc từng byte trên pipe nên không nuốt
 * gói SFTP / byte tunnel đứng sau mật khẩu.
 *
 * Bản trước dùng `sshpass -p`: máy trung gian phải cài thêm gói, và mật khẩu của hop sau nằm trong
 * tham số `ssh` của hop trước, ai trên máy đó gõ `ps` cũng đọc được.
 *
 * Askpass phải là một FILE chạy được: ghi vào thư mục tạm 0700, xoá khi ssh kết thúc. File không chứa
 * mật khẩu nên có sót lại (gate chết giữa chừng) cũng không lộ gì. Thử nhiều chỗ vì /tmp hay bị mount
 * `noexec`, còn sau su/sudo thì home có thể không ghi được. `mkdir` vừa tạo vừa giữ chỗ: ai tạo sẵn
 * thư mục hay symlink trùng tên thì nó thất bại và chỗ đó bị bỏ qua.
 *
 * Bị hỏi lần HAI tức mật khẩu đầu không được nhận (hoặc máy đòi thêm mã xác thực). App không còn gì
 * để trả lời, nên askpass báo lỗi và dừng ssh: không treo, không gửi thêm một lần đăng nhập hỏng.
 *
 * Về quote: script không có nháy đơn (mỗi hop ngoài sẽ nhân chúng lên), và `ssh` cùng lệnh bên trong
 * đi qua `"$@"` nên không bị quote thêm lớp nào. `\041` là dấu `!`: csh diễn giải `!` cả trong nháy đơn.
 *
 * `env LC_ALL=C`: thông báo lỗi bằng tiếng Anh, kể cả ở máy đích nếu gate có `SendEnv LC_*`.
 */
function askpassWrapper(order: number): string {
  const askpass = [
    `mkdir "$0.used" 2>/dev/null || { printf "%s\\n" "${ASKPASS_REJECTED}$1" >&2; kill "$PPID"; exit 1; }`,
    `echo "${sshPrompt(order)}" >&2`,
    'IFS= read -r p || { kill "$PPID"; exit 1; }',
    'printf "%s\\n" "$p"'
  ]
  const format = `"#\\041/bin/sh\\n${'%s\\n'.repeat(askpass.length)}"`
  const name = `.infra-askpass-${order}-$$`
  const script = [
    'umask 077',
    'a=',
    `for d in ~/${name} /tmp/${name} /var/tmp/${name}`,
    'do mkdir "$d" 2>/dev/null || continue',
    'a="$d/ask"',
    `printf ${format} ${askpass.map(dq).join(' ')} 2>/dev/null > "$a" && chmod 700 "$a" && [ -x "$a" ] && break`,
    'rm -f "$a"',
    'rmdir "$d"',
    'a=',
    'done',
    `[ -n "$a" ] || { echo "${ASKPASS_NO_DIR}" >&2; exit 126; }`,
    'trap "rm -f \\"$a\\"; rmdir \\"$a.used\\" \\"$d\\" 2>/dev/null" EXIT',
    'trap "exit 129" HUP',
    'trap "exit 143" TERM',
    'DISPLAY=infra:0 SSH_ASKPASS="$a" SSH_ASKPASS_REQUIRE=force "$@"'
  ].join('; ')
  return `env LC_ALL=C sh -c ${shq(script)} infra-askpass`
}

function lastSshIndex(actions: LoginAction[]): number {
  for (let i = actions.length - 1; i >= 0; i--) {
    if (actions[i].kind === 'ssh') return i
  }
  return -1
}

/**
 * Chạy thẳng binary sftp-server, dò các vị trí phổ biến giữa các distro
 * (RHEL/Alma → Debian/Ubuntu → SUSE/Alpine → BSD). Dùng khi login script còn su/sudo
 * SAU hop ssh cuối (hoặc không có hop ssh nào): subsystem `-s sftp` luôn chạy dưới
 * user ssh — không xuyên qua su/sudo được, nên sửa file của user đã su sẽ bị
 * Permission denied. Chủ đích KHÔNG dùng biến/`$()`: chuỗi bị shq bọc qua nhiều hop,
 * tránh mọi ký tự `$` cho chắc (bài học METRIC_CMD).
 */
const SFTP_SERVER_PROBE =
  'if [ -x /usr/libexec/openssh/sftp-server ]; then exec /usr/libexec/openssh/sftp-server; ' +
  'elif [ -x /usr/lib/openssh/sftp-server ]; then exec /usr/lib/openssh/sftp-server; ' +
  'elif [ -x /usr/lib/ssh/sftp-server ]; then exec /usr/lib/ssh/sftp-server; ' +
  'elif [ -x /usr/libexec/sftp-server ]; then exec /usr/libexec/sftp-server; ' +
  'else echo sftp-server-not-found 1>&2; exit 127; fi'

/**
 * Xây dựng lệnh exec mở SFTP từ login script để truyền vào openSftpOverExec.
 *
 * Xử lý các tình huống theo đúng thứ tự lồng nhau. Ví dụ:
 *   steps = [ssh web-02, su admin+pass, ssh web-03+pass]
 *   → exec trên gate:
 *     ssh OPTS web-02 'su admin -c '\''ASKPASS ssh OPTS_PASSWORD web-03 -s sftp'\'''
 *   su rồi askpass của ssh lần lượt hỏi mật khẩu trên stderr, app ghi từng cái vào stdin; xong hết
 *   mới bắt đầu nói giao thức SFTP. Không máy nào phải cài thêm gì (xem `askpassWrapper`).
 *
 * su/sudo đứng SAU hop ssh cuối (vd [ssh web-02, su admin]) — hoặc login script CHỈ có
 * su/sudo — thì không dùng subsystem được (nó chạy dưới user ssh, mất quyền của user su
 * → sửa file bị Permission denied): thay bằng chạy thẳng binary sftp-server dưới user
 * đích qua su/sudo (SFTP_SERVER_PROBE). Ví dụ:
 *   [ssh web-02, su admin+pass] → ssh OPTS web-02 'su admin -c PROBE'
 *   [sudo -i]                   → sudo bash -c PROBE   (exec ngay trên endpoint cuối chain)
 *
 * Trả về null nếu không có hop ssh lẫn su/sudo (mở SFTP subsystem trực tiếp trên
 * endpoint cuối chain).
 */
export function planSftpExecFromLoginSteps(steps: LoginStepLike[]): LoginExecPlan | null {
  if (steps.length === 0) return null
  const actions = parseLoginActions(steps)
  if (actions.length === 0) return null
  const builder = new PlanBuilder(actions)

  const lastSshIdx = lastSshIndex(actions)
  // Sau hop ssh cuối chỉ có thể là su/sudo (ssh cuối đã là lastSshIdx)
  const trailing = actions.slice(lastSshIdx + 1)

  let cmd: string
  if (trailing.length === 0) {
    if (lastSshIdx === -1) return null
    cmd = builder.ssh(actions[lastSshIdx] as SshAction, '-s sftp')
  } else {
    cmd = SFTP_SERVER_PROBE
    for (let i = trailing.length - 1; i >= 0; i--) cmd = builder.wrap(trailing[i], cmd)
    if (lastSshIdx >= 0) cmd = builder.wrap(actions[lastSshIdx], cmd)
  }

  // Bọc tiếp bằng các action đứng TRƯỚC hop ssh cuối
  for (let i = lastSshIdx - 1; i >= 0; i--) cmd = builder.wrap(actions[i], cmd)
  return builder.plan(cmd)
}

const ASKPASS_PROMPT_LINE = /^\[ssh\] password \d+:\r?(?:\n|$)/gm

const PASSWORD_PROMPT =
  /^(?:\[sudo\][^\n]{0,80}?[:：]|(?:[^\n:：]{0,40}\b)?(?:password|passphrase|パスワード|mật khẩu|密码|密碼|contraseña|mot de passe|passwort|пароль|암호)[^\n:：]{0,40}[:：])[ \t]*\r?\n?/i

/**
 * Bỏ dấu nhắc mật khẩu mà `su` / `sudo` / `ssh` của login script in ra ĐẦU stderr.
 *
 * Lệnh bọc qua login script nhận mật khẩu từ stdin, nhưng `su` vẫn in "Password:" (hoặc bản địa
 * hoá: "パスワード:") ra stderr và không xuống dòng — nên mọi lệnh chạy qua host như vậy đều có
 * stderr bắt đầu bằng dấu nhắc, dính liền vào dòng lỗi thật đầu tiên. Chỉ bóc ở ĐẦU chuỗi và chỉ
 * những dấu nhắc nhận ra được, tối đa mỗi hop một cái: dòng lỗi thật kiểu `ls: cannot access`
 * không bao giờ bị đụng.
 *
 * Riêng dấu nhắc askpass là chuỗi của app và chiếm trọn một dòng nên bóc ở mọi chỗ: trước nó thường
 * có "Warning: Permanently added …" hay banner của máy đích.
 */
export function stripPasswordPrompts(stderr: string, maxPrompts = 6): string {
  let rest = stderr.replace(ASKPASS_PROMPT_LINE, '')
  for (let i = 0; i < maxPrompts; i += 1) {
    const next = rest.replace(PASSWORD_PROMPT, '')
    if (next === rest) break
    rest = next
  }
  return rest
}

/**
 * Dấu nhắc mật khẩu chung (su, sudo không đặt `-p`) nằm ở CUỐI phần stderr vừa nhận: dấu nhắc
 * không xuống dòng, chương trình đứng chờ ngay sau nó.
 */
const PROMPT_AT_END =
  /(?:password|passphrase|パスワード|mật khẩu|密码|密碼|contraseña|mot de passe|passwort|пароль|암호)[^\n:：]{0,40}[:：][ \t]*$/i

/** Giữ bấy nhiêu ký tự stderr gần nhất để dò dấu nhắc — dấu nhắc ngắn, không cần nhiều hơn. */
const PROMPT_WINDOW = 2_000

/**
 * Trả lời dấu nhắc mật khẩu của login script: nhận stderr, trả về những gì phải ghi vào stdin.
 *
 * Chỉ trả lời khi THẤY dấu nhắc, không ghi sẵn từ đầu:
 *  · bước không hỏi (sudo NOPASSWD) thì mật khẩu không rơi vào stdin của lệnh bên trong;
 *  · su đọc stdin bằng một lần `read()` — ghi sẵn nhiều dòng thì nó nuốt luôn dòng sau (mật khẩu
 *    của bước sau, hay gói SFTP đầu tiên) rồi vứt đi.
 *
 * Bước sudo và ssh có dấu nhắc riêng nên nhận ra được kể cả khi một bước trước nó không hỏi; bước su
 * dùng dấu nhắc chung nên chỉ được trả lời khi nó là bước đang chờ.
 *
 * Lớp thuần, không IO → test được.
 */
export class PasswordResponder {
  private next = 0
  private window = ''

  constructor(private readonly passwords: readonly LoginPassword[]) {}

  /** Đã nạp xong (hoặc không có mật khẩu nào để nạp). */
  get done(): boolean {
    return this.next >= this.passwords.length
  }

  push(text: string): string[] {
    const answers: string[] = []
    if (this.done) return answers
    this.window = (this.window + text).slice(-PROMPT_WINDOW)
    while (!this.done) {
      const index = this.findPrompt()
      if (index < 0) break
      answers.push(`${this.passwords[index].password}\n`)
      this.next = index + 1
      this.window = ''
    }
    return answers
  }

  private findPrompt(): number {
    for (let i = this.next; i < this.passwords.length; i++) {
      const prompt = this.passwords[i].prompt
      if (prompt !== null && this.window.includes(prompt.trimEnd())) return i
    }
    return this.passwords[this.next].prompt === null && PROMPT_AT_END.test(this.window) ? this.next : -1
  }
}

/**
 * Mật khẩu của user mà lệnh sẽ chạy dưới quyền trên máy đích — dùng làm mật khẩu sudo khi cần
 * lên root (MCP Installer). Là mật khẩu của bước su/sudo CUỐI nếu login script kết thúc bằng nó
 * (`su - admin` + mật khẩu → user là admin), nếu không thì của hop ssh cuối. `undefined` = login
 * script không đổi user (dùng mật khẩu của endpoint SSH); `null` = có đổi user nhưng không có mật khẩu.
 */
export function loginTargetPassword(steps: LoginStepLike[]): string | null | undefined {
  const actions = parseLoginActions(steps)
  const last = actions.at(-1)
  if (!last) return undefined
  if (last.kind === 'sudo') {
    // sudo -i: đã là root, không cần. sudo -u admin: mật khẩu đi kèm là của NGƯỜI GỌI sudo, không phải
    // của admin → không dùng được làm mật khẩu sudo của admin.
    return last.user === null ? undefined : null
  }
  return last.password
}

/**
 * Xây dựng lệnh exec chạy `command` trên máy đích của login script (Bulk exec / Monitoring / MCP /
 * tunnel). Ví dụ steps = [ssh web-01] + command = "uptime" →
 *   `ssh -o StrictHostKeyChecking=no … web-01 'uptime'`
 *
 * su/sudo đứng SAU hop ssh cuối bị bỏ qua: lệnh chạy dưới user ssh của máy đích (dùng
 * `planExecAsLoginUser` nếu cần chạy dưới user đã su).
 *
 * Trả về null nếu không có hop ssh nào (chạy command trực tiếp trên endpoint cuối chain).
 */
export function planExecFromLoginSteps(steps: LoginStepLike[], command: string): LoginExecPlan | null {
  if (steps.length === 0) return null
  const actions = parseLoginActions(steps)
  const lastSshIdx = lastSshIndex(actions)
  if (lastSshIdx === -1) return null
  const used = actions.slice(0, lastSshIdx + 1)
  const builder = new PlanBuilder(used)
  let cmd = command
  for (let i = lastSshIdx; i >= 0; i--) cmd = builder.wrap(used[i], cmd)
  return builder.plan(cmd)
}

/**
 * Chạy `command` ở ĐÚNG chỗ và dưới ĐÚNG user mà phiên SFTP của host này đang đứng — tức cùng
 * cấu trúc với `planSftpExecFromLoginSteps`, chỉ thay "mở sftp" bằng lệnh.
 *
 * Khác `planExecFromLoginSteps` ở su/sudo đứng SAU hop ssh cuối (hoặc login script chỉ có
 * su/sudo): hàm kia bỏ qua chúng và chạy dưới user ssh; ở đây chúng được giữ. Cần cho thao tác
 * file (nén/giải nén): thứ tạo ra phải thuộc về đúng user mà pane Remote đang duyệt, nếu không
 * user thấy file trong SFTP mà không sửa/xoá được nó.
 *
 * Trả về null khi login script không có ssh/su/sudo nào → chạy `command` thẳng trên endpoint.
 */
export function planExecAsLoginUser(steps: LoginStepLike[], command: string): LoginExecPlan | null {
  if (steps.length === 0) return null
  const actions = parseLoginActions(steps)
  if (actions.length === 0) return null
  const builder = new PlanBuilder(actions)
  let cmd = command
  for (let i = actions.length - 1; i >= 0; i--) cmd = builder.wrap(actions[i], cmd)
  return builder.plan(cmd)
}
