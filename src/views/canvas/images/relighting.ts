export type Lamp = {
  name: string
  yaw: number
  pitch: number
  power: number
  soft: boolean
  color: string
}
export type Lighting = { brightness: number; temperature: number; lamps: Lamp[] }

export function lamp(name: string, yaw: number, pitch: number, power = 80, soft = true, color = '#ffffff'): Lamp {
  return { name, yaw, pitch, power, soft, color }
}
const rim = () => lamp('轮廓光', 145, 30, 65, false, '#cbe6ff')
const scene = (yaw: number, pitch: number, brightness = 50, temperature = 5600, soft = true, ...extra: Lamp[]): Lighting =>
  ({ brightness, temperature, lamps: [lamp('主光源', yaw, pitch, 80, soft), ...extra] })

export const presets = {
  三点布光: scene(-45, 30, 50, 5600, true, lamp('补光', 55, 5, 35), rim()),
  伦勃朗布光: scene(-50, 45, 39, 4800, false),
  分割光: scene(90, 0, 44, 5400, false),
  顶心戏剧: scene(0, 85, 32, 4900, false),
  动漫柔光: scene(-25, 25, 68, 5900, true, lamp('补光', 60, 0, 45, true, '#ffd5e6')),
  赛博朋克: { brightness: 42, temperature: 6200, lamps: [lamp('主光源', -65, 15, 95, false, '#ff3293'), lamp('轮廓光', 115, 15, 90, false, '#25dfff')] },
  自然光: scene(-35, 40),
  黄金时刻: scene(65, 10, 56, 3400),
  蓝调时刻: scene(-60, 12, 41, 8800),
  高调光: scene(15, 25, 76, 5800, true, lamp('补光', -50, 0, 65)),
  低调光: scene(-70, 30, 25, 5100, false),
  轮廓光: scene(0, 0, 35, 5700, true, lamp('轮廓光', 165, 15, 100, false)),
  剪影: scene(180, 0, 20, 4300, false),
  霓虹灯: scene(55, 20, 43, 6800, false, lamp('补光', -80, 0, 85, false, '#ae50ff')),
  实景光: scene(45, -15, 46, 3200),
  明暗对比: scene(-75, 15, 36, 4600, false),
  篝火光: scene(0, -45, 38, 2200, false),
  月夜神秘: scene(125, 55, 27, 9600, true, lamp('补光', -40, 5, 22, true, '#9fcaff')),
}

export function vector(yaw: number, pitch: number) {
  const a = yaw * Math.PI / 180
  const b = pitch * Math.PI / 180
  return [Math.sin(a) * Math.cos(b), Math.sin(b), Math.cos(a) * Math.cos(b)]
}

export function relightPrompt(scene: Lighting, preset: string) {
  const lights = scene.lamps.map(({ name, yaw, pitch, power, soft, color }) => {
    const side = ['正前','右前','右','右后','正后','左后','左','左前'][Math.round((yaw + 360) / 45) % 8]
    const position = Math.abs(pitch) === 90 ? (pitch > 0 ? '正上方' : '正下方') : side + (pitch > 0 ? '上方' : pitch < 0 ? '下方' : '方')
    return name + '从' + position + '照射（方位' + yaw + '°，仰角' + pitch + '°），' +
      (soft ? '柔光' : '硬光') + '，强度' + power + '%，灯色' + color
  })
  return '仅对原图重新布光，' + (preset ? '采用' + preset + '风格，' : '') +
    '全局亮度' + scene.brightness + '%，色温' + scene.temperature + 'K。以镜头方向为正前方，向右为正角度。' +
    lights.join('。') + '。根据材质和遮挡重建高光、投影与反射，保留原图构图、人物身份、物体结构、固有色及所有文字，不添加灯具或标注。'
}
