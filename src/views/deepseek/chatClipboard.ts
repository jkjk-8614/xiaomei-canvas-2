import type { ClipboardEvent } from 'react'

export function takeChatImages(event: ClipboardEvent<HTMLTextAreaElement>) {
  const images = Array.from(event.clipboardData.files).filter(file => file.type.startsWith('image/'))
  if (images.length) event.preventDefault()
  return images
}

export async function readChatClipboardImage(file: File): Promise<string> {
  if (file.size > 50 * 1024 * 1024) throw new Error('图片超过 50 MB')
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.onerror = reader.onabort = () => reject(new Error('无法读取剪贴板图片'))
    reader.readAsDataURL(file)
  })
}
