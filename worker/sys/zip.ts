import { inflateRawSync } from 'node:zlib'

// Enough of the zip format for Azure DevOps downloads: stored and deflated entries, no zip64, no encryption.

export interface ZipEntry {
  name: string
  size: number
  compressedSize: number
  method: number
  crc: number
  offset: number
}

const EOCD = 0x06054b50
const CENTRAL = 0x02014b50
const LOCAL = 0x04034b50
const STORED = 0
const DEFLATED = 8
const MAX_COMMENT = 0xffff

export class ZipError extends Error {}

export function zipEntries(zip: Buffer): ZipEntry[] {
  const end = findEnd(zip)
  const count = zip.readUInt16LE(end + 10)
  let at = zip.readUInt32LE(end + 16)
  const entries: ZipEntry[] = []
  for (let i = 0; i < count; i += 1) {
    if (at + 46 > zip.length || zip.readUInt32LE(at) !== CENTRAL) throw new ZipError('Bad zip directory.')
    const flags = zip.readUInt16LE(at + 8)
    const nameLength = zip.readUInt16LE(at + 28)
    const extraLength = zip.readUInt16LE(at + 30)
    const commentLength = zip.readUInt16LE(at + 32)
    const nameBytes = zip.subarray(at + 46, at + 46 + nameLength)
    entries.push({
      name: (flags & 0x800 ? nameBytes.toString('utf8') : nameBytes.toString('latin1')).replace(/\\/g, '/'),
      method: zip.readUInt16LE(at + 10),
      crc: zip.readUInt32LE(at + 16),
      compressedSize: zip.readUInt32LE(at + 20),
      size: zip.readUInt32LE(at + 24),
      offset: zip.readUInt32LE(at + 42)
    })
    at += 46 + nameLength + extraLength + commentLength
  }
  return entries
}

function rawData(zip: Buffer, entry: ZipEntry): Buffer {
  const at = entry.offset
  if (at + 30 > zip.length || zip.readUInt32LE(at) !== LOCAL) throw new ZipError('Bad zip entry.')
  const start = at + 30 + zip.readUInt16LE(at + 26) + zip.readUInt16LE(at + 28)
  return zip.subarray(start, start + entry.compressedSize)
}

export function zipRead(zip: Buffer, entry: ZipEntry): Buffer {
  const data = rawData(zip, entry)
  if (entry.method === STORED) return Buffer.from(data)
  if (entry.method === DEFLATED) return inflateRawSync(data)
  throw new ZipError(`Unsupported zip compression (${entry.method}).`)
}

export function isDirectory(entry: ZipEntry): boolean {
  return entry.name.endsWith('/')
}

/** A stored (uncompressed) zip; for re-packing entries that are already compressed or small. */
export function zipWrite(files: { name: string; data: Buffer }[]): Buffer {
  return pack(files.map(file => ({ name: file.name, method: STORED, crc: crc32(file.data), size: file.data.length, data: file.data })))
}

/** Some of a zip's entries as a zip of their own, copied without inflating them again. */
export function zipSubset(zip: Buffer, entries: readonly ZipEntry[]): Buffer {
  return pack(
    entries.map(entry => {
      if (entry.method !== STORED && entry.method !== DEFLATED) throw new ZipError(`Unsupported zip compression (${entry.method}).`)
      return { name: entry.name, method: entry.method, crc: entry.crc, size: entry.size, data: rawData(zip, entry) }
    })
  )
}

interface Packed {
  name: string
  method: number
  crc: number
  size: number
  data: Buffer
}

function pack(files: readonly Packed[]): Buffer {
  const locals: Buffer[] = []
  const centrals: Buffer[] = []
  let offset = 0
  for (const file of files) {
    const name = Buffer.from(file.name, 'utf8')
    const local = Buffer.alloc(30)
    local.writeUInt32LE(LOCAL, 0)
    local.writeUInt16LE(20, 4)
    local.writeUInt16LE(0x800, 6)
    local.writeUInt16LE(file.method, 8)
    local.writeUInt32LE(file.crc, 14)
    local.writeUInt32LE(file.data.length, 18)
    local.writeUInt32LE(file.size, 22)
    local.writeUInt16LE(name.length, 26)
    locals.push(local, name, file.data)
    const central = Buffer.alloc(46)
    central.writeUInt32LE(CENTRAL, 0)
    central.writeUInt16LE(20, 4)
    central.writeUInt16LE(20, 6)
    central.writeUInt16LE(0x800, 8)
    central.writeUInt16LE(file.method, 10)
    central.writeUInt32LE(file.crc, 16)
    central.writeUInt32LE(file.data.length, 20)
    central.writeUInt32LE(file.size, 24)
    central.writeUInt16LE(name.length, 28)
    central.writeUInt32LE(offset, 42)
    centrals.push(central, name)
    offset += 30 + name.length + file.data.length
  }
  const directory = Buffer.concat(centrals)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(EOCD, 0)
  end.writeUInt16LE(files.length, 8)
  end.writeUInt16LE(files.length, 10)
  end.writeUInt32LE(directory.length, 12)
  end.writeUInt32LE(offset, 16)
  return Buffer.concat([...locals, directory, end])
}

function findEnd(zip: Buffer): number {
  const floor = Math.max(0, zip.length - 22 - MAX_COMMENT)
  for (let at = zip.length - 22; at >= floor; at -= 1) {
    if (zip.readUInt32LE(at) === EOCD) return at
  }
  throw new ZipError('Not a zip file.')
}

let table: Uint32Array | null = null

export function crc32(data: Buffer): number {
  if (!table) {
    table = new Uint32Array(256)
    for (let n = 0; n < 256; n += 1) {
      let c = n
      for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
      table[n] = c >>> 0
    }
  }
  let crc = 0xffffffff
  for (let i = 0; i < data.length; i += 1) crc = table[(crc ^ data[i]!) & 0xff]! ^ (crc >>> 8)
  return (crc ^ 0xffffffff) >>> 0
}
