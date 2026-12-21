import test from 'node:test'
import assert from 'node:assert/strict'

const values = new Map()
globalThis.localStorage = {
  getItem(key) { return values.has(key) ? values.get(key) : null },
  setItem(key, value) { values.set(key, String(value)) },
  removeItem(key) { values.delete(key) },
}

const storage = await import('../src/lib/storage.js')
const { actions, initializeData } = await import('../src/lib/store.js')
const KEY = 'calira:data:v1'

test('saves and reloads data while preserving defaults', async () => {
  const data = { ...storage.emptyData(), checkIns: [{ id: 'one', pain: 3 }], name: 'Fabian' }
  await storage.saveData(data)
  assert.deepEqual(await storage.loadData(), data)
})

test('keeps malformed stored data and blocks accidental overwrite', async () => {
  const original = '{"checkIns":'
  values.set(KEY, original)
  const loaded = await storage.loadData()
  assert.deepEqual(loaded, storage.emptyData())
  assert.equal(storage.getStorageIssue()?.kind, 'corrupt')
  await assert.rejects(storage.saveData(storage.emptyData()), /nicht überschrieben/)
  assert.equal(values.get(KEY), original)
})

test('allows an explicit recovery save after corruption', async () => {
  values.set(KEY, '{broken')
  await storage.loadData()
  const recovered = { ...storage.emptyData(), name: 'Recovered' }
  await storage.saveData(recovered, { allowOverwriteCorrupt: true })
  assert.deepEqual(await storage.loadData(), recovered)
  assert.equal(storage.getStorageIssue(), null)
})

test('reports browser storage write failures', async () => {
  const originalSet = globalThis.localStorage.setItem
  globalThis.localStorage.setItem = () => { throw new Error('quota exceeded') }
  await assert.rejects(storage.saveData(storage.emptyData()), /quota exceeded/)
  globalThis.localStorage.setItem = originalSet
})

test('imports and merges entries without duplicate ids inside the imported batch', async () => {
  values.set(KEY, JSON.stringify({ ...storage.emptyData(), checkIns: [{ id: 'existing' }] }))
  await initializeData()
  const counts = actions.importData({ checkIns: [{ id: 'new' }, { id: 'new' }, { id: 'existing' }] }, { merge: true })
  assert.deepEqual(counts, { checkIns: 3, medications: 0, supplements: 0, flares: 0 })
  const reloaded = await initializeData()
  assert.deepEqual(reloaded.checkIns.map((item) => item.id), ['existing', 'new'])
})

test('rejects import files without recognized entry arrays', () => {
  assert.throws(() => actions.importData({ name: 'No entries' }), /keine erkennbaren Einträge/)
})
