import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { ref, computed } from 'vue'
import ts from 'typescript'

// Exercise the actual component handlers with API calls replaced by test doubles.
const source = readFileSync(new URL('../src/views/TaskPage.vue', import.meta.url), 'utf8')
  .match(/<script setup lang="ts">([\s\S]*?)<\/script>/)[1].replace(/^import .*$/gm, '')
const compiled = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None } }).outputText
function component(accounts, refresh = async () => ({ data: { imported: 1, errors: [] } }), enabled = false, history = async () => ({ data: { items: [{ id: '1', title: '练习', course_name: '数学' }], incomplete_courses: 0 } })) {
  const requests = []
  const dependencies = {
    ref, computed, onMounted() {}, onUnmounted() {},
    authAPI: { me: async () => ({ data: { id: 42 } }) },
    assignmentAPI: { refresh: async body => { requests.push(body); return refresh(body) }, yuketangAvailability: async () => ({ data: { enabled } }), yuketangHistory: history },
    learningAPI: { tasks: async () => ({ data: { items: [] } }) },
    readPlatformCredentials: userId => { assert.equal(userId, 42); return accounts },
  }
  const instance = new Function(...Object.keys(dependencies), compiled + '\nreturn { startRefresh, syncAssignments, syncDialog, syncPlatform, credentials, syncError, message, yuketangItems, yuketangLoaded };')(...Object.values(dependencies))
  return { ...instance, requests }
}

test('refresh prompts when no saved accounts exist and supports one-time platform selection', async () => {
  const view = component({})
  await view.startRefresh()
  assert.equal(view.syncDialog.value, true)
  assert.equal(view.requests.length, 0)
  view.syncPlatform.value = 'smartestu'
  view.credentials.value = { username: 'test-student', password: 'test-password' }
  await view.syncAssignments()
  assert.deepEqual(view.requests, [{ smartestu_id: 'test-student', smartestu_password: 'test-password' }])
  assert.equal(view.syncDialog.value, false)
  assert.equal(view.credentials.value.password, '')
})

test('refresh uses both saved platforms directly without prompting', async () => {
  const view = component({ chaoxing: { username: 'cx-test', password: 'cx-test-password' }, smartestu: { username: 'se-test', password: 'se-test-password' } })
  await view.startRefresh()
  assert.equal(view.syncDialog.value, false)
  assert.deepEqual(view.requests, [{ chaoxing_username: 'cx-test', chaoxing_password: 'cx-test-password', smartestu_id: 'se-test', smartestu_password: 'se-test-password' }])
})

test('saved account failures stay visible and allow another refresh', async () => {
  const view = component({ chaoxing: { username: 'cx-test', password: 'test-password' } }, async () => { throw new Error('test-only failure') })
  await view.startRefresh()
  assert.match(view.message.value, /个人中心/)
  assert.equal(view.syncDialog.value, false)
  await view.startRefresh()
  assert.equal(view.requests.length, 2)
})

test('refresh retrieves rain classroom and learning platform independently', async () => {
  const view = component({ chaoxing: { username: 'test', password: 'test' } }, undefined, true)
  await view.startRefresh()
  assert.equal(view.requests.length, 1)
  assert.equal(view.yuketangLoaded.value, true)
  assert.equal(view.yuketangItems.value[0].title, '练习')
  assert.match(view.message.value, /雨课堂读取 1 条/)
})

test('rain classroom can refresh alone and reports failure without discarding platform success', async () => {
  const alone = component({}, undefined, true)
  await alone.startRefresh()
  assert.equal(alone.syncDialog.value, false)
  assert.equal(alone.yuketangItems.value.length, 1)
  const mixed = component({ chaoxing: { username: 'test', password: 'test' } }, undefined, true, async () => { throw new Error('offline') })
  await mixed.startRefresh()
  assert.equal(mixed.requests.length, 1)
  assert.match(mixed.message.value, /新增 1 条作业/)
  assert.match(mixed.message.value, /雨课堂读取失败/)
  assert.equal(mixed.yuketangLoaded.value, false)
})

test('duplicate clicks do not start multiple refresh requests', async () => {
  let resolveRefresh
  const view = component({ chaoxing: { username: 'cx-test', password: 'test-password' } }, () => new Promise(resolve => { resolveRefresh = resolve }))
  const first = view.startRefresh()
  await new Promise(resolve => setImmediate(resolve))
  await view.startRefresh()
  assert.equal(view.requests.length, 1)
  resolveRefresh({ data: { imported: 0, errors: [] } })
  await first
})
