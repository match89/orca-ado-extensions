import { assert, test } from 'orca/testing'
import { parseSprintRef, sprintFileText } from './ref'

test('a sprint file round-trips and rejects anything else', () => {
  const ref = { org: 'contoso', projectId: 'p', teamId: 't' }
  assert.deepEqual(parseSprintRef(sprintFileText(ref)), ref)
  assert.equal(parseSprintRef('{"org":"contoso"}'), null)
  assert.equal(parseSprintRef('nope'), null)
})
