import { assert, test } from 'orca/testing'
import { find, findAll, fire, textOf, withFakeDom, type FakeNode } from '../board/fake-dom'
import { IDLE, type RunPlan, type RunStatus, type RunView } from '../shared/run'
import { phaseLine, runCard, runWithSavedInstall, sourceLabel, writerSent, type RunHandlers, type RunModel } from './run-view'

const fake = (node: HTMLElement) => node as unknown as FakeNode
const byKey = (root: FakeNode, key: string) => find(root, node => node.dataset.key === key)
const keysOf = (root: FakeNode) => findAll(root, node => node.tagName === 'button').map(node => node.dataset.key)
const off = (node: FakeNode | undefined) => node?.attributes.get('aria-disabled') === 'true'

const PLAN: RunPlan = {
  source: 'file',
  install: [{ folder: 'web', command: 'npm ci' }],
  run: [{ name: 'API', folder: '.', command: './mvnw spring-boot:run' }, { name: 'Web', folder: 'web', command: 'npm start' }],
  problems: []
}
const viewOf = (over: Partial<RunView> = {}): RunView => ({ plan: PLAN, workspace: { id: 'w1', name: 'feature-x' }, status: IDLE, install: true, ...over })

function draw(over: Partial<RunModel> = {}) {
  const calls: string[] = []
  const handlers: RunHandlers = {
    run: () => calls.push('run'),
    stop: () => calls.push('stop'),
    show: () => calls.push('show'),
    install: on => calls.push(`install ${on}`),
    write: () => calls.push('write'),
    reread: () => calls.push('reread')
  }
  const node = fake(runCard({ view: viewOf(), failure: null, status: IDLE, install: true, busy: false, writer: { busy: false, sent: null }, ...over }, handlers))
  return { node, calls }
}

test('the source says where the steps came from, or why there are none', () => {
  assert.equal(sourceLabel(PLAN), 'From .orca/run.md')
  assert.equal(sourceLabel({ ...PLAN, source: 'detected' }), 'Detected. Add .orca/run.md to choose the commands.')
  assert.equal(sourceLabel({ source: 'none', install: [], run: [], problems: [], note: 'No workspace yet.' }), 'No workspace yet.')
})

test('the phase line follows the run', () => {
  const status = (over: Partial<RunStatus>): RunStatus => ({ ...IDLE, ...over })
  assert.equal(phaseLine(IDLE, false), null)
  assert.equal(phaseLine(IDLE, true), 'Starting…')
  assert.equal(phaseLine(status({ phase: 'installing', installOpen: true }), false), 'Installing…')
  assert.equal(phaseLine(status({ phase: 'running', terminals: 2 }), false), 'Running 2 terminals')
  assert.equal(phaseLine(status({ phase: 'running', terminals: 1 }), false), 'Running 1 terminal')
  assert.equal(phaseLine(status({ phase: 'failed', message: 'Install failed — see the Install terminal.' }), false), 'Install failed — see the Install terminal.')
  assert.equal(phaseLine(status({ message: 'Another run is live.' }), false), 'Another run is live.')
  assert.equal(phaseLine(status({ phase: 'waiting' }), true), "Waiting for the workspace… Create it in Orca's dialog.")
})

test('an idle plan lists its steps and offers Run and the Install choice', () =>
  withFakeDom(() => {
    const { node, calls } = draw()
    const text = textOf(node)
    assert.ok(text.includes('From .orca/run.md · feature-x'))
    assert.ok(text.includes('npm ci (in web)'))
    assert.ok(text.includes('API: ./mvnw spring-boot:run'))
    assert.ok(text.includes('Web: npm start (in web)'))
    assert.deepEqual(keysOf(node), ['run-start'])
    assert.equal(byKey(node, 'run-phase'), undefined)
    fire(byKey(node, 'run-start')!, 'click')
    const box = byKey(node, 'run-install')!
    box.checked = false
    fire(box, 'change')
    assert.deepEqual(calls, ['run', 'install false'])
  }))

test('a Run after a walkthrough uses the loaded Install choice, or reads the saved one first', async () => {
  const sent: string[] = []
  const run = async (install: boolean) => {
    sent.push(`run ${install}`)
    return IDLE
  }
  await runWithSavedInstall({ view: viewOf(), install: false, readView: async () => { sent.push('read'); return viewOf() }, run })
  await runWithSavedInstall({ view: null, install: true, readView: async () => { sent.push('read'); return { ...viewOf(), install: false } }, run })
  assert.deepEqual(sent, ['run false', 'read', 'run false'])
})

test('before the plan loads, Run and the Install choice stay off', () =>
  withFakeDom(() => {
    const { node, calls } = draw({ view: null })
    assert.ok(textOf(node).includes('Reading how this pull request runs…'))
    assert.ok(off(byKey(node, 'run-start')))
    fire(byKey(node, 'run-start')!, 'click')
    const box = byKey(node, 'run-install')!
    assert.ok(off(box))
    box.checked = false
    fire(box, 'change')
    assert.equal(box.checked, true)
    assert.deepEqual(calls, [])
  }))

test('problems show their line, and a broken plan in the workspace can\'t run', () =>
  withFakeDom(() => {
    const plan: RunPlan = { ...PLAN, problems: [{ line: 4, message: 'No command.' }, { message: 'No Run section.' }] }
    const { node, calls } = draw({ view: viewOf({ plan }) })
    assert.ok(textOf(node).includes('Line 4: No command.'))
    assert.ok(textOf(node).includes('No Run section.'))
    assert.ok(off(byKey(node, 'run-start')))
    fire(byKey(node, 'run-start')!, 'click')
    assert.deepEqual(calls, [])
    const none = draw({ view: viewOf({ plan: { source: 'none', install: [], run: [], problems: [], note: 'No workspace on the branch yet.' }, workspace: null }) })
    assert.ok(textOf(none.node).includes('No workspace on the branch yet.'))
    assert.ok(!off(byKey(none.node, 'run-start')), 'Run checks it out first')
  }))

test('a live run offers Stop and Show terminals and blocks Run; a failed one can run again', () =>
  withFakeDom(() => {
    const running = draw({ status: { phase: 'running', terminals: 2, installOpen: true } })
    assert.deepEqual(keysOf(running.node), ['run-start', 'run-stop', 'run-show'])
    assert.ok(off(byKey(running.node, 'run-start')))
    assert.equal(textOf(byKey(running.node, 'run-phase')!), 'Running 2 terminals')
    fire(byKey(running.node, 'run-stop')!, 'click')
    fire(byKey(running.node, 'run-show')!, 'click')
    assert.deepEqual(running.calls, ['stop', 'show'])

    const failed = draw({ status: { phase: 'failed', terminals: 0, installOpen: true, message: 'Install failed — see the Install terminal.' } })
    assert.ok(!off(byKey(failed.node, 'run-start')))
    assert.deepEqual(keysOf(failed.node), ['run-start', 'run-stop', 'run-show'])
    assert.ok(byKey(failed.node, 'run-phase')!.className.includes('danger'))

    const busy = draw({ busy: true, status: { phase: 'running', terminals: 1, installOpen: false } })
    assert.ok(off(byKey(busy.node, 'run-stop')))
    assert.ok(off(byKey(busy.node, 'run-install')))
  }))

test('a run waiting for its workspace blocks Run and offers Cancel', () =>
  withFakeDom(() => {
    const { node, calls } = draw({ status: { phase: 'waiting', terminals: 0, installOpen: false }, view: viewOf({ workspace: null }) })
    assert.deepEqual(keysOf(node), ['run-start', 'run-stop'])
    assert.ok(off(byKey(node, 'run-start')))
    assert.equal(textOf(byKey(node, 'run-stop')!), 'Cancel')
    assert.equal(textOf(byKey(node, 'run-phase')!), "Waiting for the workspace… Create it in Orca's dialog.")
    fire(byKey(node, 'run-stop')!, 'click')
    assert.deepEqual(calls, ['stop'])
  }))

test('a detected, missing or broken plan in a workspace offers an agent to write the run file, then Read again', () =>
  withFakeDom(() => {
    const WRITE = 'Write .orca/run.md with an agent'
    assert.equal(byKey(draw().node, 'run-write'), undefined, 'a sound run file')
    assert.equal(byKey(draw({ view: viewOf({ workspace: null, plan: { ...PLAN, source: 'none', run: [], install: [] } }) }).node, 'run-write'), undefined, 'no workspace yet')
    for (const plan of [{ ...PLAN, source: 'detected' as const }, { source: 'none' as const, install: [], run: [], problems: [] }, { ...PLAN, problems: [{ line: 2, message: 'No command.' }] }]) {
      const { node, calls } = draw({ view: viewOf({ plan }) })
      assert.equal(textOf(byKey(node, 'run-write')!), WRITE)
      assert.equal(byKey(node, 'run-reread'), undefined)
      fire(byKey(node, 'run-write')!, 'click')
      assert.deepEqual(calls, ['write'])
    }

    const sent = writerSent({ status: 'sent', agent: 'claude', workspace: 'feature-x' })
    assert.equal(sent, "claude is writing .orca/run.md in feature-x. Read again once it's done.")
    assert.equal(writerSent({ status: 'sent', agent: 'copilot', workspace: 'feature-x', chat: true }), "copilot is writing .orca/run.md in feature-x, in a chat tab. Read again once it's done.")
    const after = draw({ view: viewOf({ plan: { ...PLAN, source: 'detected' } }), writer: { busy: false, sent } })
    assert.ok(textOf(after.node).includes(sent))
    fire(byKey(after.node, 'run-reread')!, 'click')
    assert.deepEqual(after.calls, ['reread'])

    const busy = draw({ view: viewOf({ plan: { ...PLAN, source: 'detected' } }), writer: { busy: true, sent: null } })
    assert.ok(off(byKey(busy.node, 'run-write')))
    fire(byKey(busy.node, 'run-write')!, 'click')
    assert.deepEqual(busy.calls, [])
  }))
