// Helper: repair DSH session logs that contain unmarked plugin events
// (`llm-image-routing/description-chunk`). These events are informational per
// the plugin's own JSDoc, so marking them `ignorable: true` is safe and lets
// older harness builds load the session history again.
//
// Usage:
//   node fix-dsh-session-logs.cjs
//
// It scans %USERPROFILE%\.dsh\sessions by default. Set DSH_SESSIONS to a
// different root if needed. Every modified file is backed up first as
// session.jsonl.zstd.bak-<timestamp> / session.jsonl.bak-<timestamp>.

const fs = require('node:fs')
const path = require('node:path')
const zlib = require('node:zlib')

const ROOT = process.env.DSH_SESSIONS || path.join(process.env.USERPROFILE || process.env.HOME, '.dsh', 'sessions')
const TARGET_TYPE = 'llm-image-routing/description-chunk'
const ZSTD_MAGIC = 0xfd2fb528

function scanZstdFrames(buffer) {
  const frames = []
  let offset = 0
  while (offset < buffer.length) {
    const start = offset
    if (buffer.length - offset < 4 || buffer.readUInt32LE(offset) !== ZSTD_MAGIC) {
      throw new Error(`bad zstd magic at byte ${offset}`)
    }
    offset += 4
    const descriptor = buffer.readUInt8(offset)
    offset += 1
    if ((descriptor & 0x18) !== 0) throw new Error('reserved zstd frame header bit')
    const contentSizeFlag = descriptor >>> 6
    const singleSegment = (descriptor & 0x20) !== 0
    const checksum = (descriptor & 0x04) !== 0
    const dictionaryFlag = descriptor & 0x03
    const dictionaryBytes = dictionaryFlag === 3 ? 4 : dictionaryFlag
    const contentSizeBytes = contentSizeFlag === 0
      ? (singleSegment ? 1 : 0)
      : 1 << contentSizeFlag
    const remainingHeaderBytes = (singleSegment ? 0 : 1) + dictionaryBytes + contentSizeBytes
    if (buffer.length - offset < remainingHeaderBytes) break
    offset += remainingHeaderBytes

    for (;;) {
      if (buffer.length - offset < 3) break
      const blockHeader = buffer.readUIntLE(offset, 3)
      offset += 3
      const lastBlock = (blockHeader & 1) !== 0
      const blockType = (blockHeader >>> 1) & 0x03
      const blockSize = blockHeader >>> 3
      if (blockType === 0x03) throw new Error('reserved zstd block type')
      const payloadBytes = blockType === 0x01 ? 1 : blockSize
      if (buffer.length - offset < payloadBytes) break
      offset += payloadBytes
      if (lastBlock) break
    }

    if (checksum) {
      if (buffer.length - offset < 4) break
      offset += 4
    }
    frames.push({ start, end: offset })
  }
  return frames
}

function decompressAll(buffer) {
  const frames = scanZstdFrames(buffer)
  if (frames.length === 0) throw new Error('empty or header-less zstd session log')
  const parts = frames.map(({ start, end }) => zlib.zstdDecompressSync(buffer.subarray(start, end)))
  return Buffer.concat(parts).toString('utf8')
}

function compressFrame(text) {
  return zlib.zstdCompressSync(Buffer.from(text), {
    params: { [zlib.constants.ZSTD_c_checksumFlag]: 1 },
  })
}

function markIgnorableInLines(lines) {
  let changed = false
  const next = lines.map((line) => {
    if (!line.trim()) return line
    let obj
    try {
      obj = JSON.parse(line)
    } catch {
      return line
    }
    if (obj && typeof obj === 'object' && obj.type === TARGET_TYPE && obj.ignorable !== true) {
      obj.ignorable = true
      changed = true
      return JSON.stringify(obj)
    }
    return line
  })
  return { next, changed }
}

function repairZstd(file) {
  const buffer = fs.readFileSync(file)
  const text = decompressAll(buffer)
  const endsWithNewline = text.endsWith('\n')
  const parts = text.split('\n')
  if (parts.length === 0) return false
  const header = parts[0]
  const eventLines = endsWithNewline ? parts.slice(1, -1) : parts.slice(1)
  const { next, changed } = markIgnorableInLines(eventLines)
  if (!changed) return false

  const eventsText = next.join('\n') + (next.length ? '\n' : '')
  const headerFrame = compressFrame(header + '\n')
  const eventsFrame = compressFrame(eventsText)
  const backup = `${file}.bak-${new Date().toISOString().replace(/[:.]/g, '-')}`
  const tmp = `${file}.tmp-${process.pid}`
  fs.copyFileSync(file, backup)
  fs.writeFileSync(tmp, Buffer.concat([headerFrame, eventsFrame]))
  fs.copyFileSync(tmp, file)
  fs.unlinkSync(tmp)
  console.log(`repaired: ${file}`)
  return true
}

function repairPlain(file) {
  const text = fs.readFileSync(file, 'utf8')
  const endsWithNewline = text.endsWith('\n')
  const parts = text.split('\n')
  if (parts.length === 0) return false
  const header = parts[0]
  const eventLines = endsWithNewline ? parts.slice(1, -1) : parts.slice(1)
  const { next, changed } = markIgnorableInLines(eventLines)
  if (!changed) return false

  const backup = `${file}.bak-${new Date().toISOString().replace(/[:.]/g, '-')}`
  const tmp = `${file}.tmp-${process.pid}`
  const outText = header + '\n' + next.join('\n') + (next.length ? '\n' : '')
  fs.copyFileSync(file, backup)
  fs.writeFileSync(tmp, outText, 'utf8')
  fs.copyFileSync(tmp, file)
  fs.unlinkSync(tmp)
  console.log(`repaired: ${file}`)
  return true
}

function walk(dir, out) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) walk(full, out)
    else if (entry.name === 'session.jsonl.zstd' || entry.name === 'session.jsonl') out.push(full)
  }
  return out
}

if (!fs.existsSync(ROOT)) {
  console.error(`session root not found: ${ROOT}`)
  process.exit(1)
}

const files = walk(ROOT, [])
let repaired = 0
for (const file of files) {
  try {
    const ok = file.endsWith('.zstd') ? repairZstd(file) : repairPlain(file)
    if (ok) repaired += 1
  } catch (error) {
    console.error(`skipped ${file}: ${error.message}`)
  }
}
console.log(`done: ${files.length} session log(s) scanned, ${repaired} repaired`)
