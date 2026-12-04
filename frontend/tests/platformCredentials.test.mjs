import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readPlatformCredentials, writePlatformCredentials } from '../src/platformCredentials.ts'

test('local platform accounts persist by user, can be updated and deleted, and ignore invalid data', () => {
  const values = new Map()
  globalThis.localStorage = {
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
    removeItem: key => values.delete(key),
  }
  const account = { username: 'test-user', password: 'test-only-password' }
  assert.deepEqual(readPlatformCredentials(1), {})
  writePlatformCredentials(1, { chaoxing: account })
  assert.deepEqual(readPlatformCredentials(1), { chaoxing: account })
  assert.deepEqual(readPlatformCredentials(2), {})
  writePlatformCredentials(1, { smartestu: account })
  assert.deepEqual(readPlatformCredentials(1), { smartestu: account })
  writePlatformCredentials(1, {})
  assert.deepEqual(readPlatformCredentials(1), {})
  assert.equal(values.size, 0)
  values.set('uniflow:assignment-accounts:1', '{broken')
  assert.deepEqual(readPlatformCredentials(1), {})
  values.set('uniflow:assignment-accounts:1', JSON.stringify({ chaoxing: { username: '', password: 'x' }, unrecognized: account }))
  assert.deepEqual(readPlatformCredentials(1), {})
  globalThis.localStorage.setItem = () => { throw new Error('storage disabled') }
  assert.throws(() => writePlatformCredentials(1, { chaoxing: account }), /storage disabled/)
  delete globalThis.localStorage
})
