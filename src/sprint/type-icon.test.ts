import { assert, test } from 'orca/testing'
import { typeKind } from './type-icon'

test('maps work item types from every process template to an icon kind', () => {
  const kinds = ['Epic', 'Feature', 'User Story', 'Product Backlog Item', 'Requirement', 'Bug', 'Task', 'Issue', 'Impediment', 'Test Case', 'Something Else'].map(typeKind)
  assert.deepEqual(kinds, ['epic', 'feature', 'story', 'story', 'story', 'bug', 'task', 'issue', 'issue', 'test', 'other'])
})
