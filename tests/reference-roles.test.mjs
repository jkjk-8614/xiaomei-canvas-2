import test from 'node:test'
import assert from 'node:assert/strict'
import { insertRole, referenceRoles, resolveRolePrompt } from '../src/views/shared/referenceRoles.ts'

test('七种用途按实际路径映射，多图同角色保留附件顺序，提示词不暴露路径', () => {
  const paths = referenceRoles.map((_, i) => 'private/' + i + '.jpg')
  const roles = Object.fromEntries(paths.map((path, i) => [path, referenceRoles[i]]))
  const text = referenceRoles.map(r => '@' + r).join('，')
  const result = resolveRolePrompt(text, [...paths].reverse(), roles)
  assert.ok(!result.includes('private/'))
  referenceRoles.forEach((role, i) => assert.ok(result.includes(role + '（图' + (7-i) + '）')))
  assert.match(resolveRolePrompt('@模特', ['a','x','b'], {a:'模特', b:'模特'}), /模特（图1、图3）/)
})

test('换图和分屏过滤不串用，普通提示词与其他引用保持原样', () => {
  assert.throws(() => resolveRolePrompt('@包装盒', ['new'], { old: '包装盒' }), /缺少 @包装盒/)
  assert.equal(resolveRolePrompt('hello@example.com @图1', ['new'], {old:'场景'}), 'hello@example.com @图1')
  assert.match(resolveRolePrompt('保留@品牌标识', ['a'], {a:'品牌标识'}, true), /^保留@品牌标识/)
  assert.deepEqual(insertRole('参考@风布置', '风格参考', 4, 4), { text: '参考@风格参考布置', cursor: 7 })
  assert.equal(insertRole('换掉它', '场景', 2, 3).text, '换掉@场景')
})
