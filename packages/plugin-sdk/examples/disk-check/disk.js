// Pure functions: output of scripts/df.sh → signals. No DOM, no `infra`, so they are easy to test.
'use strict'

var DiskCheck = (function () {
  var WARN = 85
  var DANGER = 95
  // Read-only images and memory file systems are always "full" or irrelevant
  var IGNORED = /^(tmpfs|devtmpfs|udev|overlay|shm|none|squashfs|\/dev\/loop\d+)$/

  /** `df -P` rows: source, total, used, available, capacity, mount point (may contain spaces). */
  function row(line) {
    var m = /^(\S+)\s+(\d+)\s+(\d+)\s+(-?\d+)\s+(\d+)%\s+(\/.*)$/.exec(line)
    if (!m || IGNORED.test(m[1])) return null
    return { mount: m[6], total: Number(m[2]), available: Number(m[4]), used: Number(m[5]) }
  }

  function parse(lines) {
    var out = { space: [], inodes: [], complete: false }
    var into = null
    lines.forEach(function (line) {
      if (line === '@@SPACE@@') into = out.space
      else if (line === '@@INODES@@') into = out.inodes
      else if (line === '@@DONE@@') out.complete = out.space.length > 0
      else if (into) {
        var r = row(line)
        if (r) into.push(r)
      }
    })
    return out
  }

  function size(kb) {
    var units = ['KB', 'MB', 'GB', 'TB']
    var v = kb
    var i = 0
    while (v >= 1024 && i < units.length - 1) {
      v /= 1024
      i += 1
    }
    return (v < 10 ? v.toFixed(1) : String(Math.round(v))) + ' ' + units[i]
  }

  function levelOf(used) {
    return used >= DANGER ? 'danger' : used >= WARN ? 'warn' : null
  }

  // The key names the problem (which mount point), the number goes in the title: a disk going from
  // 96% to 97% is the same problem, and the app must not notify twice.
  function signals(parsed, t) {
    var out = []
    parsed.space.forEach(function (r) {
      var level = levelOf(r.used)
      if (level) {
        out.push({
          key: 'space:' + r.mount,
          level: level,
          title: t('space', { mount: r.mount, used: r.used }),
          detail: t('free', { free: size(Math.max(0, r.available)), total: size(r.total) })
        })
      }
    })
    parsed.inodes.forEach(function (r) {
      var level = levelOf(r.used)
      if (level) out.push({ key: 'inodes:' + r.mount, level: level, title: t('inodes', { mount: r.mount, used: r.used }), detail: null })
    })
    // The app takes at most 50 signals: keep the worst
    return out
      .sort(function (a, b) {
        return (a.level === 'danger' ? 0 : 1) - (b.level === 'danger' ? 0 : 1)
      })
      .slice(0, 50)
  }

  return { parse: parse, signals: signals }
})()

if (typeof module === 'object' && module && module.exports) module.exports = DiskCheck
