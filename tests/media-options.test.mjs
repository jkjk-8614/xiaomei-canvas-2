import test from 'node:test'
import assert from 'node:assert/strict'
import { mediaServiceOptions } from '../src/providerCapabilities.ts'

const api = { id: 'id', name: 'demo', transport: 'http', hasKey: true, models: [] }
const models = ['gpt-4o-mini-tts','tts-1','speech-2.6-hd','qwen3-tts-flash','whisper-1','runware/controlnet-preprocess-depth','elevenlabs-dubbing','kling-lip-sync','tts-1','qwen3-tts-flash-realtime']
const options = (baseUrl,operation) => mediaServiceOptions([{...api,baseUrl}],operation,new Map([['id',models.map(id => ({ id }))]]))[0]?.options ?? []
test('仅按平台协议展示兼容音频，隔离深度条件、实时语音和整片翻译', () => {
  assert.equal(options('https://ai.comfly.org','speech').length,3)
  assert.equal(options('https://api.soonstudio.ai/v1','speech').length,2)
  assert.ok(options('https://maas.qianwenaiapi.com/compatible-mode/v1','speech').some(m => m.voices.includes('Cherry')))
  assert.equal(options('https://api.soonstudio.ai/v1','transcribe')[0].id,'whisper-1')
  assert.equal(options('https://api.soonstudio.ai/v1','depthApi').length,0)
  assert.equal(options('https://api.soonstudio.ai/v1','dubbing').length,0)
})
test('OpenRouter 独立目录保留音色、WAV 与参数范围，不使用普通模型列表', () => {
  const p = {...api, baseUrl:'https://openrouter.ai/api/v1',models:['gpt-4o-mini-tts']}
  const model = {id:'voice',voices:['A'],speed:[0.7,1.2],wav:true}
  assert.equal(mediaServiceOptions([p],'speech',new Map()).length,0)
  const catalogs = new Map([['id',[model]]])
  assert.deepEqual(mediaServiceOptions([p],'speech',catalogs)[0].options,[model])
  assert.equal(mediaServiceOptions([{...p,hasKey:false}],'speech',catalogs).length,0)
})
