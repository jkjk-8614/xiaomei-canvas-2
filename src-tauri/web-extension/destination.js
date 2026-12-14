globalThis.mediaTarget = function mediaTarget(item) {
  if (item.incognito || item.byExtensionId) return null
  let origin
  try {
    const source = new URL(item.url)
    if (!['https:', 'blob:', 'data:'].includes(source.protocol)) return null
    origin = source.protocol === 'blob:' ? source.origin :
      item.referrer ? new URL(item.referrer).origin : source.origin
  } catch { return null }
  const site = origin === 'https://flow.google.com' ? 'flow' :
    ['https://www.doubao.com', 'https://doubao.com'].includes(origin) ? 'doubao' : null
  const ext = /[.](png|jpg|jpeg|webp|gif|mp4)$/i.exec(item.filename)?.[1].toLowerCase()
  if (!site || !ext) return null
  const mime = ext === 'mp4' ? 'video/mp4' : 'image/' + (ext === 'jpg' ? 'jpeg' : ext)
  if (item.mime && item.mime !== 'application/octet-stream' && item.mime !== mime) return null
  return {site, ext}
}
