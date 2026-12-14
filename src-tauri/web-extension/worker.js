// No content scripts, cookie access, network requests or host permissions.
importScripts('destination.js')
chrome.downloads.onDeterminingFilename.addListener((item, suggest) => {
  const target = globalThis.mediaTarget(item)
  if (!target) { suggest(); return }
  chrome.storage.local.get(target.site).then(options => {
    if (options[target.site] !== true) { suggest(); return }
    suggest({filename: 'XiaomeiCanvas/' + target.site + '/' + crypto.randomUUID() + '.' + target.ext, conflictAction: 'uniquify'})
  }, () => suggest())
  return true
})
