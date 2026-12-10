// Zips dist/ into release/dyno-lens-<version>.zip for the Chrome Web Store
// and Edge Add-ons. `npm run package` builds first. manifest.json sits at the
// root of the zip, as both stores require. Written without a zip dependency:
// a plain ZIP archive with deflate and no extras.
import { mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { crc32, deflateRawSync } from 'node:zlib'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const dist = join(root, 'dist')
const releaseDir = join(root, 'release')

const manifest = JSON.parse(readFileSync(join(dist, 'manifest.json'), 'utf8'))
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
if (manifest.version !== pkg.version) {
  console.error(`dist/manifest.json is ${manifest.version} but package.json is ${pkg.version}. Run \`npm run build\`.`)
  process.exit(1)
}

function listFiles(dir) {
  return readdirSync(dir, { withFileTypes: true })
    .flatMap((entry) => (entry.isDirectory() ? listFiles(join(dir, entry.name)) : [join(dir, entry.name)]))
    .sort()
}

const files = listFiles(dist)
const sourceMaps = files.filter((file) => file.endsWith('.map'))
if (sourceMaps.length > 0) {
  console.error('dist/ holds source maps from `npm run watch`. Run `npm run build` first.')
  process.exit(1)
}

// A fixed timestamp (2026-01-01 00:00) keeps the zip the same for the same files.
const DOS_TIME = 0
const DOS_DATE = ((2026 - 1980) << 9) | (1 << 5) | 1

const locals = []
const centrals = []
let offset = 0
for (const file of files) {
  const name = Buffer.from(relative(dist, file).split(sep).join('/'), 'utf8')
  const data = readFileSync(file)
  const compressed = deflateRawSync(data, { level: 9 })
  const crc = crc32(data)

  const local = Buffer.alloc(30)
  local.writeUInt32LE(0x04034b50, 0)
  local.writeUInt16LE(20, 4) // version needed
  local.writeUInt16LE(0x0800, 6) // UTF-8 names
  local.writeUInt16LE(8, 8) // deflate
  local.writeUInt16LE(DOS_TIME, 10)
  local.writeUInt16LE(DOS_DATE, 12)
  local.writeUInt32LE(crc, 14)
  local.writeUInt32LE(compressed.length, 18)
  local.writeUInt32LE(data.length, 22)
  local.writeUInt16LE(name.length, 26)
  local.writeUInt16LE(0, 28)

  const central = Buffer.alloc(46)
  central.writeUInt32LE(0x02014b50, 0)
  central.writeUInt16LE(20, 4) // version made by
  central.writeUInt16LE(20, 6)
  central.writeUInt16LE(0x0800, 8)
  central.writeUInt16LE(8, 10)
  central.writeUInt16LE(DOS_TIME, 12)
  central.writeUInt16LE(DOS_DATE, 14)
  central.writeUInt32LE(crc, 16)
  central.writeUInt32LE(compressed.length, 20)
  central.writeUInt32LE(data.length, 24)
  central.writeUInt16LE(name.length, 28)
  central.writeUInt32LE(offset, 42)

  locals.push(local, name, compressed)
  centrals.push(central, name)
  offset += local.length + name.length + compressed.length
}

const centralSize = centrals.reduce((size, part) => size + part.length, 0)
const end = Buffer.alloc(22)
end.writeUInt32LE(0x06054b50, 0)
end.writeUInt16LE(files.length, 8)
end.writeUInt16LE(files.length, 10)
end.writeUInt32LE(centralSize, 12)
end.writeUInt32LE(offset, 16)

rmSync(releaseDir, { recursive: true, force: true })
mkdirSync(releaseDir, { recursive: true })
const zipPath = join(releaseDir, `dyno-lens-${pkg.version}.zip`)
writeFileSync(zipPath, Buffer.concat([...locals, ...centrals, end]))
console.log(`Wrote ${relative(root, zipPath)} (${files.length} files, ${(statSync(zipPath).size / 1024).toFixed(1)} KB)`)
