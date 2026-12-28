/* global infra, DiskCheck */
// The app opens this page hidden, once per scheduled run, and closes it when the run has reported.
// Nobody is at the computer: only checks.*, declared scripts on run.target and storage.* work here.
'use strict'

var t = infra.i18n({
  en: { space: '{mount} is {used}% full', inodes: '{mount}: {used}% of inodes used', free: '{free} free of {total}' },
  vi: { space: '{mount} đã dùng {used}%', inodes: '{mount}: đã dùng {used}% inode', free: 'Còn {free} trên {total}' },
  ja: { space: '{mount} の使用率 {used}%', inodes: '{mount}: inode 使用率 {used}%', free: '空き {free} / {total}' }
})

infra.checks.run(function (run) {
  return infra.hosts.runScript(run.target.id, 'df', { timeoutMs: 60000 }).then(function (res) {
    var parsed = DiskCheck.parse(res.stdout)
    // No complete output means "could not check". Returning [] here would say "all good".
    if (res.error || !parsed.complete) throw new Error('df did not finish')
    return DiskCheck.signals(parsed, t)
  })
})
