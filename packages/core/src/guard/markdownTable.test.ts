import { describe, expect, it } from 'vitest'
import { parseMarkdownTable, splitTableRow } from '@infra/shared'

describe('splitTableRow', () => {
  it('bỏ dấu | ở hai đầu và trim từng ô', () => {
    expect(splitTableRow('| load % |  240 | 310 |')).toEqual(['load %', '240', '310'])
  })

  it('chấp nhận dòng không có | ở hai đầu', () => {
    expect(splitTableRow('a | b')).toEqual(['a', 'b'])
  })

  it('giữ \\| là ký tự trong ô, không ngắt ô', () => {
    expect(splitTableRow('| `ps aux \\| head` | ok |')).toEqual(['`ps aux | head`', 'ok'])
  })

  it('ô rỗng vẫn được giữ chỗ', () => {
    expect(splitTableRow('| a |  | c |')).toEqual(['a', '', 'c'])
  })
})

describe('parseMarkdownTable', () => {
  it('tách tiêu đề, căn lề và các hàng', () => {
    const t = parseMarkdownTable(['| Host | Load | CPU |', '|:---|---:|:-:|', '| app-01 | 240 | 34 |', '| web-01 | 12 | 8 |'])
    expect(t).toEqual({
      header: ['Host', 'Load', 'CPU'],
      align: ['left', 'right', 'center'],
      rows: [
        ['app-01', '240', '34'],
        ['web-01', '12', '8']
      ]
    })
  })

  it('dòng ngăn không có dấu : thì không ép căn lề', () => {
    expect(parseMarkdownTable(['| a | b |', '|---|---|'])?.align).toEqual([null, null])
  })

  it('dòng ngăn có khoảng trắng bên trong ô vẫn nhận', () => {
    expect(parseMarkdownTable(['| a | b |', '| --- | :-- |'])?.align).toEqual([null, 'left'])
  })

  it('không có dòng ngăn thì không phải bảng', () => {
    expect(parseMarkdownTable(['| a | b |', '| 1 | 2 |'])).toBeNull()
    expect(parseMarkdownTable(['| a | b |'])).toBeNull()
  })

  it('dòng ngăn khác số cột với tiêu đề thì không phải bảng', () => {
    expect(parseMarkdownTable(['| a | b | c |', '|---|---|'])).toBeNull()
  })

  it('hàng thiếu ô được bù, thừa ô thì cắt', () => {
    const t = parseMarkdownTable(['| a | b |', '|---|---|', '| 1 |', '| 1 | 2 | 3 |'])
    expect(t?.rows).toEqual([
      ['1', ''],
      ['1', '2']
    ])
  })
})
