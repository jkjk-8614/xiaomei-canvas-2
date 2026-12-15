import type { MediaStorageSettings } from '../api'

export const PROVIDERS = [
  { id: 'r2', label: 'Cloudflare R2', endpoint: 'https://<账户 ID>.r2.cloudflarestorage.com' },
  { id: 'alibabaOss', label: '阿里云 OSS', endpoint: 'https://oss-cn-hangzhou.aliyuncs.com' },
  { id: 'cloudinary', label: 'Cloudinary', endpoint: '' },
  { id: 'temp6789', label: '6789 临时图床', endpoint: 'https://app.example.org' },
  { id: 'qiniu', label: '七牛云', endpoint: 'https://upload-z2.qiniup.com' },
] as const

export function validPublicPrefix(prefix: string) {
  try {
    const url = new URL(prefix.trim())
    return ['https:', 'http:'].includes(url.protocol) && !url.username && !url.password && !/[?#]/.test(prefix)
  } catch {
    return false
  }
}

export function videoStorageStatus(settings: MediaStorageSettings | null | undefined, prefix: string, source: 'auto' | 'temp6789' | 'publicUrl' = 'auto') {
  if (source === 'publicUrl') {
    return validPublicPrefix(prefix)
      ? { label: '自有公网', detail: '请先将参考图上传到该目录，保留原文件名。提交时只发送图片网址。', uploading: false }
      : { label: '请填写自有公网地址', detail: '填写可公开访问的 HTTP 或 HTTPS 目录地址，不含账号、查询参数或片段。', uploading: false, blocked: true }
  }
  if (source === 'temp6789' && settings) {
    return settings.temporaryReady
      ? { label: '6789 临时图床', detail: '无需自有公网。提交时将原图上传到 6789，链接通常有效 72 小时，持链接者可查看原图。', uploading: true }
      : { label: '6789 尚未配置', detail: '此版本尚未配置 6789 应用授权，请联系软件提供方。无需填写个人域名。', uploading: false, blocked: true }
  }
  if (settings === undefined) return { label: '正在读取图床设置', detail: '', uploading: false }
  if (settings === null) return { label: '图床设置读取失败', detail: '请重新打开视频工作台或检查图床设置。', uploading: false }
  const profile = settings.profiles[settings.provider]
  const name = PROVIDERS.find(item => item.id === settings.provider)?.label
  if (settings.autoUpload) {
    if (settings.provider === 'temp6789' && profile?.config.endpoint) {
      return { label: '6789 临时图床自动上传', detail: '提交视频时，参考原图会上传到 6789。持链接者可查看，链接通常有效 72 小时。', uploading: true }
    }
    if (!profile?.hasCredentials) {
      return { label: '图床缺少凭据', detail: '请在资产管理中补全图床凭据。', uploading: false }
    }
    const url = profile.config.publicBaseUrl.trim()
    return {
      label: `${name} 自动上传`,
      detail: `视频参考图将上传到 ${name}，使用图床返回的公网链接。${url}`,
      uploading: true,
    }
  }
  const fallback = prefix.trim() ? '按公网前缀和文件名引用参考图，请确保图片已上传。' : '参考图将随请求直接发送给视频平台。'
  if (settings.provider === 'temp6789') {
    return { label: '6789 自动上传已关', detail: fallback, uploading: false }
  }
  return profile?.hasCredentials
    ? { label: `${name} 已保存，自动上传已关`, detail: `${fallback} 如需自动上传，请在「资产管理 → 图床 / 媒体存储」开启全局素材上传并保存。`, uploading: false }
    : { label: prefix.trim() ? '已设置公网前缀' : '', detail: fallback, uploading: false }
}
