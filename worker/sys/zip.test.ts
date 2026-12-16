import { deflateRawSync } from 'node:zlib'
import { assert, test } from 'orca/testing'
import { crc32, zipEntries, zipRead, zipWrite } from './zip'

test('zip: reads back what it writes, names in UTF-8', () => {
  const zip = zipWrite([
    { name: 'logs/Stage 1/Job.txt', data: Buffer.from('hello') },
    { name: 'screenshots/Suite -- test ✓ (failed).png', data: Buffer.from([1, 2, 3]) }
  ])
  const entries = zipEntries(zip)
  assert.deepEqual(entries.map(entry => entry.name), ['logs/Stage 1/Job.txt', 'screenshots/Suite -- test ✓ (failed).png'])
  assert.equal(zipRead(zip, entries[0]!).toString(), 'hello')
  assert.deepEqual([...zipRead(zip, entries[1]!)], [1, 2, 3])
})

test('zip: inflates deflated entries', () => {
  const text = Buffer.from('compressible '.repeat(200))
  const zip = zipWrite([{ name: 'a.txt', data: deflateRawSync(text) }])
  // Mark the single entry as deflated with its real size, as a zip tool would.
  zip.writeUInt16LE(8, 8)
  const central = zip.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]))
  zip.writeUInt16LE(8, central + 10)
  zip.writeUInt32LE(text.length, central + 24)
  const [entry] = zipEntries(zip)
  assert.equal(entry!.size, text.length)
  assert.equal(zipRead(zip, entry!).toString(), text.toString())
})

test('zip: refuses data that is not a zip', () => {
  assert.throws(() => zipEntries(Buffer.from('not a zip at all, just some text')), /Not a zip/)
})

test('zip: crc32 matches the standard check value', () => {
  assert.equal(crc32(Buffer.from('123456789')), 0xcbf43926)
})
