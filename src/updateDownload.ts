function speedLabel(rate: number) {
  if (rate >= 1024 ** 2) return (rate / 1024 ** 2).toFixed(1) + ' MB/s'
  if (rate >= 1024) return Math.floor(rate / 1024) + ' KB/s'
  return Math.floor(rate) + ' B/s'
}

export function trackUpdateDownload(show: (status: string) => void, now = () => performance.now()) {
  let timer: ReturnType<typeof setInterval> | undefined
  let previous = 0
  let started = 0
  let bytes = 0
  let percent = 0
  let speed = ''
  let stopped = false

  function reset() {
    clearInterval(timer)
    timer = undefined
    speed = ''
  }

  function render() {
    show(speed ? `下载 ${percent}% · ${speed}` : `正在下载更新 ${percent}%`)
  }

  function sampleSpeed() {
    const time = now()
    if (time <= started) return
    speed = speedLabel((bytes - previous) * 1000 / (time - started))
    previous = bytes
    started = time
    render()
  }

  function progress(sample: [number, number] | null) {
    if (stopped) return
    if (sample === null || sample[0] === 100) {
      reset()
      show(sample === null ? '正在重连…' : '正在安装更新…')
      return
    }
    if (sample[1] < bytes) reset()
    ;[percent, bytes] = sample
    if (timer === undefined) {
      previous = bytes
      started = now()
      timer = setInterval(sampleSpeed, 1000)
    }
    render()
  }

  return { progress, stop() { stopped = true; reset() } }
}
