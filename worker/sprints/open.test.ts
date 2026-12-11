import { assert, test } from 'orca/testing'
import { sprintFileName } from './open'

test('names the sprint file by organization and team, refusing anything path-like', () => {
  assert.equal(sprintFileName('contoso', 'abc-123'), 'contoso.abc-123.adosprint')
  assert.equal(sprintFileName('contoso', 'abc-123', ' Core/Platform  Team '), 'Sprint - Core Platform Team (contoso).adosprint')
  assert.throws(() => sprintFileName('contoso', '../x'))
  assert.throws(() => sprintFileName('Bad Org', 'abc'))
})
