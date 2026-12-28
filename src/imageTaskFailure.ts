const HTTP_FAILURES: Record<string, string> = {
  400: '平台拒绝了请求，请检查模型、生成参数和参考图',
  401: 'API 密钥无效或已过期，请在 API 设置中检查密钥',
  402: '平台余额或额度不足，请检查账户用量',
  403: '平台拒绝访问，请检查密钥和模型权限',
  404: '找不到接口或模型，请检查 API 请求地址和模型名称',
  408: '图片服务响应超时，请稍后重试',
  413: '提交内容过大，请缩小参考图后重试',
  422: '平台无法处理请求，请检查生成参数和参考图',
  429: '请求过于频繁或额度已用完，请稍后重试或检查账户用量',
  504: '图片服务响应超时，请稍后重试',
}

export function imageTaskFailureReason(error?: string | null): string {
  const message = (error ?? '').trim().replace(/\s*\(request[_ ]id\s*:\s*[^)]*\)$/i, '')
  if (message.includes('Protocol error (DOM.setFileInputFiles): Not allowed')) {
    return '浏览器扩展拒绝了 Flow 参考图上传，生成尚未提交。请重启画布后重试。'
  }
  if ([
    'Flow 未打开素材选择窗口，未提交生成',
    'Flow 未能接收素材文件，未提交生成',
    'Flow 不支持该素材格式，未提交生成',
    '浏览器扩展上传的单个素材须小于 50 MB，请压缩素材或使用独立 Chrome 窗口，未提交生成',
    '未找到上传的 Flow 素材，未提交生成',
    '无法将上传的素材添加到提示框，未提交生成',
    'Flow 提示框中未出现参考素材，未提交生成',
    '未确认参考图上传成功，请检查 Flow 上传提示',
  ].includes(message)) {
    return message
  }
  if (message.includes('Protocol error (Target.attachToBrowserTarget): Not allowed')) {
    return '浏览器扩展未能下载 Flow 原图。请先到 Flow 项目查看并下载结果，避免重复生成。'
  }
  const http = /^(?:接口返回|HTTP)\s+(\d{3})(?:\s*[：:]\s*|\s+|$)([\s\S]*)/i.exec(message)
  const raw = http ? http[2].trim() : message
  // Saved tasks can contain an HTML error page with a Chinese title.
  const html = /<(?:!doctype\s+html|html|head|title|body|style|script)\b/i.test(raw)
  if (html && http?.[1] === '403') {
    return '平台拦截了生图请求（HTTP 403）。请检查 API 地址和模型权限，或联系平台排查。'
  }
  if (html && !http) return '图片服务返回了网页，请检查 API 请求地址。'
  const detail = html ? '' : raw

  if (message.startsWith('响应格式无法解析：missing field `data`')) {
    return '平台响应中缺少图片数据，请先在平台查看原任务结果，避免重复生成。'
  }
  if (http?.[1].startsWith('2') && /\b(?:HTTP\s*502|502 Bad Gateway)\b/i.test(detail)) {
    return '生成服务返回 HTTP 502，请先在平台查看原任务结果，避免重复生成。'
  }
  if (/^(?:(?:请求失败|下载结果图失败)[：:]\s*)?error sending request for url\b/i.test(detail)) {
    return '无法连接图片服务，请检查网络和 API 请求地址后重试。'
  }
  if (/^(?:(?:读取响应失败|读取结果图失败)[：:]\s*)?error (?:decoding|reading) response body\b/i.test(detail)) {
    return '读取图片服务的响应失败，请检查网络后重试。'
  }
  if (/\b(?:finishReason:\s*(?:SAFETY|IMAGE_SAFETY|PROHIBITED_CONTENT)|content_policy_violation|moderation_blocked|prohibited[_ ]content|safety[_ ]block)\b/i.test(detail)) {
    return '平台的内容审核拦截了请求，请调整提示词或参考图后重试。'
  }
  const imageUploadLimit = /\bimage upload field exceeds the (\d+)\s*(MiB|MB)\b/i.exec(detail)
  if ((http?.[1] === '400' || http?.[1] === '413') && imageUploadLimit) {
    return `参考图超过平台的 ${imageUploadLimit[1]} ${imageUploadLimit[2]} 上传上限，请压缩参考图后重试（HTTP ${http[1]}）。`
  }
  if (/\b(?:upstream error|do request failed)\b/i.test(detail) && (!http || http[1].startsWith('5'))) {
    const code = http ? `（错误码 ${http[1]}）` : ''
    return `生图平台未能完成对上游服务的请求${code}。请稍后重试。若多次失败，请切换生图平台或联系平台客服。`
  }
  if (/\p{Script=Han}/u.test(detail)) return message

  if (/\b(?:insufficient[_ ](?:quota|balance|credits)|quota exceeded|out of credits)\b/i.test(detail)) {
    return '平台余额或额度不足，请检查账户用量。'
  }
  if (http?.[1] === '403' && /direct language-model API access is not enabled/i.test(detail)) {
    return '平台未向当前账号开放此接口。请在 API 设置检查生图密钥和模型权限，或切换可用的生图模型（HTTP 403）。'
  }
  if (http?.[1].startsWith('2')) {
    return `平台暂未返回图片，请先在平台查看原任务状态（HTTP ${http[1]}）。`
  }
  if (http) {
    const code = http[1]
    const reason = HTTP_FAILURES[code] ?? (Number(code) >= 500
      ? '图片服务暂时不可用，请稍后重试'
      : '图片服务拒绝了请求，请检查平台设置后重试')
    return `${reason}（HTTP ${code}）。`
  }
  if (/\b(?:timed?\s*out|timeout|deadline exceeded)\b/i.test(detail)) {
    return '图片服务响应超时，请稍后重试。'
  }
  return message ? '图片任务执行失败，请检查平台设置后重试。' : '任务未返回失败原因，请重试。'
}
