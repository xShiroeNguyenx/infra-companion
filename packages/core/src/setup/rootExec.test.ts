import { describe, expect, it } from 'vitest'
import { loginTargetPassword } from '../connection/loginScript'
import { SETUP_SUDO_PROMPT, setupJobScript, setupKillCommand, setupPgidPath, wrapAsRoot } from './rootExec'

const PASS = 'S3cret-pass'

describe('wrapAsRoot', () => {
  it('runs as root directly when the login user is root', () => {
    const out = wrapAsRoot('dnf install -y nginx', 'root', null)
    expect(out.passwords).toEqual([])
    expect(out.command).toBe(`env DEBIAN_FRONTEND=noninteractive bash -lc 'dnf install -y nginx'`)
  })

  it('uses sudo -n when sudo needs no password', () => {
    const out = wrapAsRoot('systemctl enable --now nginx', 'sudo-nopasswd', PASS)
    expect(out.command.startsWith('sudo -H -n env DEBIAN_FRONTEND=noninteractive bash -lc ')).toBe(true)
    expect(out.passwords).toEqual([])
    expect(out.command).not.toContain(PASS)
  })

  it('feeds the sudo password through stdin, never on the command line', () => {
    const out = wrapAsRoot('dnf install -y nginx', 'sudo-password', PASS)
    expect(out.command).not.toContain(PASS)
    expect(out.command).toContain(`sudo -k -H -S -p '${SETUP_SUDO_PROMPT}'`)
    expect(out.passwords).toEqual([{ prompt: SETUP_SUDO_PROMPT, password: PASS }])
  })

  it('refuses sudo-password mode without a stored password', () => {
    expect(() => wrapAsRoot('id', 'sudo-password', null)).toThrow(/sudo password/)
  })

  it('quotes single quotes so the command reaches bash unchanged', () => {
    const out = wrapAsRoot(`echo 'it''s' && printf '%s\\n' "a b"`, 'root', null)
    expect(out.command).toBe(`env DEBIAN_FRONTEND=noninteractive bash -lc 'echo '\\''it'\\'''\\''s'\\'' && printf '\\''%s\\n'\\'' "a b"'`)
  })

  it('keeps the sudo prompt free of % (sudo expands it)', () => {
    expect(SETUP_SUDO_PROMPT).not.toContain('%')
    expect(SETUP_SUDO_PROMPT.startsWith('[sudo]')).toBe(true)
  })
})

describe('loginTargetPassword', () => {
  it('is undefined when the script has no su/sudo/ssh step', () => {
    expect(loginTargetPassword([])).toBeUndefined()
    expect(loginTargetPassword([{ send: 'cd /srv' }])).toBeUndefined()
  })

  it('is the password of the last ssh hop', () => {
    expect(loginTargetPassword([{ send: 'ssh deploy@app-01' }, { send: PASS, secret: true }])).toBe(PASS)
  })

  it('is the password of the user switched to with su', () => {
    expect(loginTargetPassword([{ send: 'ssh deploy@app-01' }, { send: 'one', secret: true }, { send: 'su - admin' }, { send: PASS, secret: true }])).toBe(PASS)
  })

  it('is null when the last hop has no stored password', () => {
    expect(loginTargetPassword([{ send: 'ssh deploy@app-01' }])).toBeNull()
  })

  it('is undefined after sudo -i (already root, no password needed)', () => {
    expect(loginTargetPassword([{ send: 'sudo -i' }, { send: PASS, secret: true }])).toBeUndefined()
  })

  it('is null after sudo -u: the stored password belongs to the caller, not the target user', () => {
    expect(loginTargetPassword([{ send: 'sudo -u admin -i' }, { send: PASS, secret: true }])).toBeNull()
  })
})

describe('setup job script and kill command', () => {
  const PGID = '/var/tmp/infra-companion-setup-abc-1.pgid'

  it('records the process group before the command and keeps its exit code', () => {
    const script = setupJobScript('dnf install -y nginx', PGID)
    expect(script.split('\n')).toEqual([`cut -d' ' -f5 /proc/self/stat > ${PGID}`, `trap 'rm -f ${PGID}' EXIT`, 'dnf install -y nginx'])
  })

  it('uses no $ so the script survives the login-script wrappers', () => {
    expect(setupJobScript('true', PGID)).not.toContain('$')
    expect(setupKillCommand(PGID, 'TERM')).not.toContain('$')
  })

  it('signals the whole group and never group 0 or 1', () => {
    const kill = setupKillCommand(PGID, 'KILL')
    expect(kill).toContain("grep -xE '[0-9]{2,}'")
    expect(kill).toContain('xargs -r kill -KILL --')
  })

  it('derives the pgid file from the session marker', () => {
    expect(setupPgidPath('/var/tmp/infra-companion-setup-abc.mark', 'F00D-1')).toBe('/var/tmp/infra-companion-setup-abc-f00d1.pgid')
  })
})
