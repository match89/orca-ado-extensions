import { assert, test } from 'orca/testing'
import { imageMime, looksLikeTestOutput, matchScreenshots } from './screenshot-match'

const TESTS = [
  { title: 'Planned Activities - Appointments User sees due date of appointment @sit', automatedName: 'Planned Activities - Appointments.User sees due date of appointment @sit' },
  { title: 'Login shows an error for a wrong password', automatedName: '' }
]

test('screenshots: a Cypress failure screenshot matches its test', () => {
  const found = matchScreenshots(
    [
      'screenshots/appointments.cy.ts/Planned Activities - Appointments -- User sees due date of appointment @sit (failed).png',
      'screenshots/login.cy.ts/Login -- shows an error for a wrong password (failed) (attempt 2).png'
    ],
    TESTS
  )
  assert.deepEqual(found, [[0], [1]])
})

test('screenshots: a cut-off file name still matches', () => {
  assert.deepEqual(matchScreenshots(['Planned Activities - Appointments -- User sees due date of app.png'], TESTS), [[0]])
})

test('screenshots: the folder can carry the test name', () => {
  assert.deepEqual(matchScreenshots(['test-results/login-shows-an-error-for-a-wrong-password/test-failed-1.png'], TESTS), [[1]])
})

test('screenshots: unrelated images match nothing', () => {
  assert.deepEqual(matchScreenshots(['assets/logo.png', 'screenshots/Dashboard -- loads widgets (failed).png'], TESTS), [[], []])
})

test('screenshots: a test that failed in two test runs gets the screenshot in both', () => {
  assert.deepEqual(matchScreenshots(['Login -- shows an error for a wrong password (failed).png'], [TESTS[1]!, TESTS[0]!, TESTS[1]!]), [[0, 2]])
})

test('screenshots: only test output counts as an unmatched screenshot', () => {
  assert.equal(looksLikeTestOutput('drop/screenshots.zip/cypress/screenshots/a.cy.ts/x (failed).png'), true)
  assert.equal(looksLikeTestOutput('drop/web/assets/images/map_marker_green.png'), false)
})

test('screenshots: mime follows the extension', () => {
  assert.equal(imageMime('a.JPG'), 'image/jpeg')
  assert.equal(imageMime('b.png'), 'image/png')
})
