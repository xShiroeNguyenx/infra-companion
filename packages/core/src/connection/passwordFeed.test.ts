import { EventEmitter } from 'node:events'
import { describe, expect, it } from 'vitest'
import { feedLoginPasswords, PASSWORD_SETTLE_MS, type PasswordChannel } from './passwordFeed'

/** Kênh exec giả: ghi lại những gì được ghi vào stdin, cho bắn stderr tuỳ ý. */
class FakeChannel extends EventEmitter implements PasswordChannel {
  readonly stderr = new EventEmitter()
  readonly written: string[] = []
  ended = false
  get writable(): boolean {
    return !this.ended
  }
  write(data: string): boolean {
    this.written.push(data)
    return true
  }
  end(): void {
    this.ended = true
  }
  prompt(text: string): void {
    this.stderr.emit('data', Buffer.from(text, 'utf8'))
  }
}

describe('feedLoginPasswords', () => {
  it('không có mật khẩu → xong ngay, không đụng stdin', async () => {
    const channel = new FakeChannel()
    await feedLoginPasswords(channel, [], { endStdin: true })
    expect(channel.written).toEqual([])
    expect(channel.ended).toBe(false)
  })

  it('lệnh một phát: chờ dấu nhắc, ghi mật khẩu rồi đóng stdin', async () => {
    const channel = new FakeChannel()
    const done = feedLoginPasswords(channel, [{ prompt: null, password: 'PW' }], { endStdin: true })
    expect(channel.written).toEqual([]) // chưa thấy dấu nhắc thì chưa ghi gì
    channel.prompt('Password: ')
    await done
    expect(channel.written).toEqual(['PW\n'])
    expect(channel.ended).toBe(true)
  })

  it('SFTP / tunnel: giữ stdin mở, và chỉ xong sau khoảng nghỉ', async () => {
    const channel = new FakeChannel()
    let finished = false
    const done = feedLoginPasswords(channel, [{ prompt: '[sudo] password 1: ', password: 'PW' }], { endStdin: false }).then(() => {
      finished = true
    })
    channel.prompt('[sudo] password 1: ')
    expect(channel.written).toEqual(['PW\n'])
    await new Promise((resolve) => setTimeout(resolve, PASSWORD_SETTLE_MS / 4))
    expect(finished).toBe(false)
    await done
    expect(finished).toBe(true)
    expect(channel.ended).toBe(false)
  })

  it('kênh đóng trước khi thấy dấu nhắc → vẫn xong (người chờ không treo), không ghi gì', async () => {
    const channel = new FakeChannel()
    const done = feedLoginPasswords(channel, [{ prompt: null, password: 'PW' }], { endStdin: true })
    channel.emit('close')
    await done
    expect(channel.written).toEqual([])
  })
})
