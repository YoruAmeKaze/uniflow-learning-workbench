import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseDesktopWork, resolveDesktopWork } from './chaoxingDesktopWork'

const list = 'https://mooc1.chaoxing.com/work/getAllWork?courseId=11&classId=22&cpi=33'
const html = `<ul><li><a class="inspectTask" data="44">第五章作业</a><span>截止时间：2027-01-01 20:00</span><a class="inspectTask" data="44" data2="0" data3="0">做作业</a></li></ul><script>
$(".inspectTask").click(function() {
$.ajax({url: _HOST_CP2_ + "/work/isExpire"});
url = _HOST_CP2_+ "/work/doHomeWorkNew?courseId=" + courseId + "&classId=" + classId + "&workId=" + workRelationId + "&workAnswerId="
+ workRelationAnswerId + "&isdisplaytable=2&mooc=1&enc=0123456789abcdef0123456789abcdef&workSystem=0&cpi=33&openc=0123456789abcdef0123456789abcdef&standardEnc=";
});</script>`

test('resolves computer work entry only after successful platform validation', async () => {
  const [entry] = parseDesktopWork(html, list)
  assert.equal(entry.title, '第五章作业')
  const url = new URL(await resolveDesktopWork(entry, async (input) => {
    const check = new URL(input)
    assert.equal(check.pathname, '/mooc-ans/work/isExpire')
    assert.equal(check.searchParams.get('workRelationId'), '44')
    return Response.json({ status: '0', standardEnc: 'abcdef0123456789abcdef0123456789' })
  }, list))
  assert.equal(url.pathname, '/mooc-ans/work/doHomeWorkNew')
  assert.equal(url.searchParams.get('workId'), '44')
  assert.equal(url.searchParams.get('standardEnc'), 'abcdef0123456789abcdef0123456789')
})

test('refuses invalid validation or missing parameters and uses course list', async () => {
  const [entry] = parseDesktopWork(html, list)
  assert.equal(await resolveDesktopWork(entry, async () => Response.json({ status: '1' }), list), entry.fallback)
  assert.equal(await resolveDesktopWork(entry, async () => { throw new Error('offline') }, list), entry.fallback)
  const [missing] = parseDesktopWork(html.replaceAll('openc=0123456789abcdef0123456789abcdef', 'openc='), list)
  assert.equal(missing.target, '')
  assert.equal(await resolveDesktopWork(missing, async () => { throw new Error('should not call') }, list), missing.fallback)
  assert.deepEqual(parseDesktopWork(html, 'https://evil.example/work/getAllWork?courseId=11&classId=22&cpi=33'), [])
})
