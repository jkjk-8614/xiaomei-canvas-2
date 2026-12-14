const statusLine = document.querySelector('[role=status]')
for (const box of document.querySelectorAll('input')) {
  box.disabled = true
  chrome.storage.local.get(box.id).then(value => {
    box.checked = value[box.id] === true
    box.disabled = false
  }).catch(() => { statusLine.textContent = '设置读取失败' })
  box.onchange = () => chrome.storage.local.set({[box.id]: box.checked}).catch(() => {
    box.checked = !box.checked
    statusLine.textContent = '设置保存失败'
  })
}
