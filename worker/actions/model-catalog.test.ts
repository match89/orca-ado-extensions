import { assert, test } from 'orca/testing'
import { CATALOG_KEEP_MS, createModelCatalog, modelsOf } from './model-catalog'

const REPLY = {
  ok: true,
  result: {
    models: [
      { id: 'claude-opus-5.5', label: 'Claude Opus 5.5', description: 'Deep\nwork', isDefault: false, efforts: [{ value: 'low', label: 'Low' }, { value: 'high', label: 'High', description: 'Slow' }, { value: 'x y' }], defaultEffort: 'high', effortsKnown: true },
      { id: 'gpt-5', efforts: [], defaultEffort: 'medium' },
      { id: 'gpt 5; rm' },
      { id: 'gpt-5', label: 'twice' },
      'not a model'
    ]
  }
}

test('a model listing keeps valid ids and levels, with clean text', () => {
  assert.deepEqual(modelsOf(REPLY), [
    {
      id: 'claude-opus-5.5',
      label: 'Claude Opus 5.5',
      description: 'Deep work',
      efforts: [
        { value: 'low', label: 'Low', description: '' },
        { value: 'high', label: 'High', description: 'Slow' }
      ],
      defaultEffort: 'high'
    },
    { id: 'gpt-5', label: 'gpt-5', description: '', efforts: [], defaultEffort: null }
  ])
  assert.equal(modelsOf({ ok: false, error: { message: 'no agent' } }), null)
  assert.equal(modelsOf('nonsense'), null)
})

test('the catalog asks Orca once a while per CLI, asks again soon after a failure, and forgets on reload', async () => {
  let time = 0
  const asked: string[][] = []
  let fail = false
  const catalog = createModelCatalog(async args => {
    asked.push(args)
    return fail ? { code: 1, stdout: '', stderr: 'boom' } : { code: 0, stdout: JSON.stringify(REPLY), stderr: '' }
  }, () => time)
  const [first, second] = await Promise.all([catalog.of('copilot'), catalog.of('copilot')])
  assert.equal(first?.length, 2)
  assert.equal(second, first, 'one listing is shared')
  assert.deepEqual(asked, [['agent', 'models', '--agent=copilot', '--json']])
  time = CATALOG_KEEP_MS - 1
  await catalog.of('copilot')
  assert.equal(asked.length, 1)
  catalog.forget()
  fail = true
  assert.equal(await catalog.of('copilot'), null)
  assert.equal(asked.length, 2)
  fail = false
  time += 30_000
  assert.equal(await catalog.of('copilot'), null, 'a failure is kept a short while')
  time += 31_000
  assert.equal((await catalog.of('copilot'))?.length, 2)
  assert.equal(asked.length, 3)
})
