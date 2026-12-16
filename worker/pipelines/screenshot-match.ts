// Matches screenshot file names to failed test titles.
// Cypress names a failure screenshot "<describe> -- <it> (failed).png" (plus " (attempt 2)" on retries); JUnit titles
// usually join the same parts with spaces. Playwright and others put the test title in the folder name instead.

const IMAGE_EXT = /\.(png|jpe?g|gif|webp|bmp)$/i
const MIN_PARTIAL_CHARS = 16

export function isImageName(name: string): boolean {
  return IMAGE_EXT.test(name)
}

export function imageMime(name: string): string {
  const ext = (IMAGE_EXT.exec(name)?.[1] ?? 'png').toLowerCase()
  return ext === 'jpg' || ext === 'jpeg' ? 'image/jpeg' : `image/${ext}`
}

export function normalizeTitle(text: string): string {
  return text
    .toLowerCase()
    .replace(IMAGE_EXT, '')
    .replace(/\((failed|attempt \d+)\)/g, ' ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
}

export interface MatchTarget {
  title: string
  automatedName: string
}

// Unmatched images are listed only when their path looks like test output, not like the app's own pictures.
const TEST_OUTPUT = /screenshot|snapshot|failed|failure|test-results|playwright|cypress|selenium/i

export function looksLikeTestOutput(path: string): boolean {
  return TEST_OUTPUT.test(path)
}

/** For each image path, the indexes of the tests it shows; several when the same test failed in more than one test run. */
export function matchScreenshots(paths: string[], tests: MatchTarget[]): number[][] {
  const titles = tests.map(test => [normalizeTitle(test.title), normalizeTitle(test.automatedName)].filter(text => text !== ''))
  return paths.map(file => {
    const parts = file.split('/').filter(Boolean)
    const names = [parts.at(-1) ?? '', parts.at(-2) ?? ''].map(normalizeTitle).filter(text => text !== '')
    const scores = titles.map(options => Math.max(0, ...names.flatMap(name => options.map(title => score(name, title)))))
    const best = Math.max(0, ...scores)
    return best > 0 ? scores.flatMap((value, index) => (value === best ? [index] : [])) : []
  })
}

function score(name: string, title: string): number {
  if (name === title) return 3
  const shorter = name.length < title.length ? name : title
  const longer = shorter === name ? title : name
  // Both directions: file names get cut at the file system's limit, and titles may add tags such as "@smoke".
  if (shorter.length >= MIN_PARTIAL_CHARS && longer.includes(shorter)) return 2 + shorter.length / longer.length / 2
  const words = new Set(title.split(' '))
  const nameWords = name.split(' ')
  const shared = nameWords.filter(word => words.has(word)).length
  const ratio = shared / Math.max(nameWords.length, words.size)
  return ratio >= 0.8 ? ratio : 0
}
