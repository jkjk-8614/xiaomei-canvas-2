import assert from 'node:assert/strict'
import test from 'node:test'
import { readChatClipboardImage, takeChatImages } from '../src/views/deepseek/chatClipboard.ts'

test('ordinary paste stays native, image files are attached once in clipboard order', () => {
  let prevented = 0
  const paste = files => takeChatImages({
    clipboardData: { files },
    preventDefault() { prevented++ },
  })
  const note = { type: 'text/plain' }
  const first = { type: 'image/png' }
  const second = { type: 'image/jpeg' }
  assert.deepEqual(paste([]), [])
  assert.deepEqual(paste([note]), [])
  assert.equal(prevented, 0)
  assert.deepEqual(paste([first, note, second]), [first, second])
  assert.equal(prevented, 1)
})

test('oversized images are rejected before reading', async () => {
  await assert.rejects(readChatClipboardImage({ size: 50 * 1024 * 1024 + 1 }), /50 MB/)
})
