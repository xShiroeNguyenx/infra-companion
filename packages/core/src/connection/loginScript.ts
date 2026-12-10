/**
 * Chuyển "login script" (các bước gõ sau khi vào gate: ssh / su / sudo + secret) thành
 * MỘT lệnh exec không tương tác chạy trên gate, để các tính năng không có tty
 * (SFTP, Bulk exec, Monitoring) tái hiện được đường đi tới máy đích bên trong.
 *
 * Mật khẩu su/sudo KHÔNG BAO GIỜ nằm trong lệnh: lệnh là tham số dòng lệnh của shell trên gate /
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
 * SSH opts cho hop xác thực bằng password (qua sshpass):
 * - PreferredAuthentications=password trước: prompt do CLIENT sinh ra → LC_ALL=C ép thành
 *   "password:" tiếng Anh để sshpass match. Keyboard-interactive thì prompt do SERVER gửi
 *   (có thể là "パスワード:" tiếng Nhật) — sshpass không match được, chỉ để fallback.
 * - NumberOfPasswordPrompts=1: sai pass thì fail ngay, không để sshpass retry cùng pass
 *   nhiều lần gây khoá tài khoản.
 */
const EXEC_SSH_OPTS_PASSWORD =
  '-o StrictHostKeyChecking=no -o ConnectTimeout=10 -o PreferredAuthentications=password,keyboard-interactive -o NumberOfPasswordPrompts=1'

export type LoginStepLike = { send: string; secret?: boolean }

/** Một mật khẩu su/sudo phải nạp qua stdin, theo đúng thứ tự máy hỏi. */
export interface LoginPassword {
  /**
   * Dấu nhắc riêng app đặt cho bước sudo (`sudo -p`) — nhận ra chính xác bước nào đang hỏi.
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

type LoginAction =
  | { kind: 'ssh'; target: string; password: string | null }
  | { kind: 'su'; user: string; password: string | null }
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
 * Bộ dựng lệnh cho MỘT lần plan: gom mật khẩu su/sudo theo thứ tự thực thi.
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
      if (action.kind === 'ssh' || !action.password) continue
      const order = this.passwords.length + 1
      this.order.set(action, order)
      this.passwords.push({ prompt: action.kind === 'sudo' ? sudoPrompt(order) : null, password: action.password })
    }
  }

  /** Bọc lệnh bằng một action su/sudo/ssh. */
  wrap(action: LoginAction, inner: string): string {
    if (action.kind === 'ssh') return buildSshHopCmd(action.target, action.password, inner)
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

/**
 * Tiền tố sshpass cho SSH hop cần password.
 *
 * Chỉ dùng cho `ssh` — ssh đọc password từ /dev/tty (controlling terminal), nên sshpass
 * cấp một pty riêng để trả lời prompt mà KHÔNG đụng stdin/stdout (nơi dữ liệu SFTP chảy
 * qua). KHÔNG dùng cho su/sudo: nhiều bản su ghi prompt ra stderr rồi đọc password từ
 * /dev/tty theo cách sshpass không bắt được → treo.
 *
 * `env LC_ALL=C`: ép prompt ssh client thành tiếng Anh ("...password:") để sshpass match
 * chuỗi mặc định "assword"; prompt tiếng Nhật "パスワード:" sẽ không match.
 *
 * Còn lại một chỗ mật khẩu nằm trên dòng lệnh: `sshpass -p`. sshpass tự xoá mật khẩu khỏi argv
 * của nó ngay khi chạy, nhưng hop ssh lồng ở hop sau vẫn nằm trong tham số của `ssh` ở hop trước.
 */
function sshpassPrefix(password: string): string {
  return `env LC_ALL=C sshpass -p ${shq(password)} `
}

/** Bọc innerCmd bởi một SSH hop trung gian (dùng sshpass khi hop có password). */
function buildSshHopCmd(target: string, password: string | null, innerCmd: string): string {
  if (password) return `${sshpassPrefix(password)}ssh ${EXEC_SSH_OPTS_PASSWORD} ${target} ${shq(innerCmd)}`
  return `ssh ${EXEC_SSH_OPTS} ${target} ${shq(innerCmd)}`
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
 *     ssh OPTS web-02 'su admin -c '\''env LC_ALL=C sshpass -p PASS_WEB3 ssh OPTS_PASSWORD web-03 -s sftp'\'''
 *   su hỏi mật khẩu trên stderr, app ghi PASS_SU vào stdin rồi mới bắt đầu nói giao thức SFTP;
 *   ssh dùng sshpass (pty riêng) để trả password, stdin/stdout giữ sạch cho dữ liệu.
 *   Yêu cầu: máy chạy ssh-có-password (vd web-02) phải cài sẵn sshpass.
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
    const lastSsh = actions[lastSshIdx] as { kind: 'ssh'; target: string; password: string | null }
    cmd = lastSsh.password
      ? `${sshpassPrefix(lastSsh.password)}ssh ${EXEC_SSH_OPTS_PASSWORD} ${lastSsh.target} -s sftp`
      : `ssh ${EXEC_SSH_OPTS} ${lastSsh.target} -s sftp`
  } else {
    cmd = SFTP_SERVER_PROBE
    for (let i = trailing.length - 1; i >= 0; i--) cmd = builder.wrap(trailing[i], cmd)
    if (lastSshIdx >= 0) cmd = builder.wrap(actions[lastSshIdx], cmd)
  }

  // Bọc tiếp bằng các action đứng TRƯỚC hop ssh cuối
  for (let i = lastSshIdx - 1; i >= 0; i--) cmd = builder.wrap(actions[i], cmd)
  return builder.plan(cmd)
}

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
 */
export function stripPasswordPrompts(stderr: string, maxPrompts = 6): string {
  let rest = stderr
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
 * Bước sudo có dấu nhắc riêng nên nhận ra được kể cả khi một bước trước nó không hỏi; bước su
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
