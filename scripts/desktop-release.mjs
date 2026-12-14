import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync,
  statSync, writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join, resolve } from 'node:path'

const [mode, input] = process.argv.slice(2)
const root = resolve(input)
const tag = process.env.RELEASE_TAG
const buildRevision = Number(process.env.GITHUB_RUN_NUMBER)
const blockedPath = /(?:^|\/)(?:\.env(?:$|\.)|user_data\/|\.xiaomei-data\/|node_modules\/|target\/|dist\/|cache\/|logs\/|ComfyUI\/|[^/]+\.(?:sqlite3?|db|pem|pfx|key)$)/i
const gpuRuntime = /(?:onnxruntime_providers_(?:cuda|tensorrt|rocm|dml)|cudnn|cudart|cublas)/i
const platforms = [
  { target: 'x86_64-pc-windows-msvc', platform: 'win32', arch: 'x64', artifact: 'nsis', suffix: 'Windows-x64.exe' },
  { target: 'aarch64-apple-darwin', platform: 'darwin', arch: 'arm64', artifact: 'zip', suffix: 'macOS-arm64.zip' },
]

function run(program, args, cwd = process.cwd()) {
  return execFileSync(program, args, { cwd, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 })
}

function assert(condition, message) {
  if (!condition) throw new Error(message)
}

function readJson(file) {
  return JSON.parse(readFileSync(file, 'utf8'))
}

function writeJson(file, value) {
  writeFileSync(file, JSON.stringify(value, null, 2) + '\n')
}

function sha256(file) {
  return createHash('sha256').update(readFileSync(file)).digest('hex')
}

function matchesPackagedBinary(built, packaged, platform) {
  const expected = readFileSync(built)
  const actual = readFileSync(packaged)
  if (actual.equals(expected)) return true
  if (platform !== 'win32') return false

  // Tauri marks the NSIS copy without changing the original executable.
  const unbundledMarker = Buffer.from('__TAURI_BUNDLE_TYPE_VAR_UNK')
  const offset = expected.indexOf(unbundledMarker)
  if (offset < 0 || expected.indexOf(unbundledMarker, offset + 1) >= 0) return false
  expected.write('__TAURI_BUNDLE_TYPE_VAR_NSS', offset, unbundledMarker.length, 'ascii')
  return actual.equals(expected)
}

function single(items, purpose) {
  assert(items.length === 1, 'Expected one ' + purpose + ', found ' + items.length)
  return items[0]
}

function assetName(item) {
  return 'xiaomei-canvas-' + tag + '-' + item.suffix
}

function dataDirFiles(directory) {
  return readdirSync(directory, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name))
}

function prepare() {
  const tracked = run('git', ['ls-files', '-z'], root).split('\0').filter(Boolean)
  assert(tracked.length > 0, 'Release checkout contains no tracked source')
  const disallowed = tracked.filter((file) => blockedPath.test(file) || gpuRuntime.test(file))
  assert(disallowed.length === 0, 'Unexpected tracked files: ' + disallowed.join(', '))
  const config = readJson(join(root, 'src-tauri', 'tauri.conf.json'))
  const version = config.version
  assert(/^\d+\.\d+\.\d+$/.test(version), 'Tauri version must be a stable semantic version')
  const [major, minor, patch] = version.split('.')
  const displayVersion = tag.slice(1)
  assert(displayVersion === version || (minor === '0' && displayVersion === major + '.' + patch.padStart(2, '0')),
    'Release tag does not match the Tauri version')
  const cargoManifest = readFileSync(join(root, 'src-tauri', 'Cargo.toml'), 'utf8')
  assert(cargoManifest.match(/^version = "([^"]+)"/m)?.[1] === version, 'Cargo and Tauri versions differ')
  const commit = run('git', ['rev-parse', 'HEAD'], root).trim()
  writeJson(join(root, 'src-tauri', 'release-build.json'), { version, displayVersion, tag, buildRevision, commit })
  writeJson(join(root, 'src-tauri', 'release.bundle.json'), {
    bundle: { resources: [...config.bundle.resources.map(file => file === '../node_modules/playwright-core/' ? 'playwright-core/' : file), 'release-build.json'] },
  })
}

function collect() {
  const item = single(platforms.filter((entry) => entry.target === process.env.RELEASE_TARGET), 'platform')
  const build = readJson(join(root, 'src-tauri', 'release-build.json'))
  assert(build.tag === tag && build.buildRevision === buildRevision, 'Build metadata does not match this run')
  const release = join(root, 'src-tauri', 'target', item.target, 'release')
  const output = resolve('release-assets')
  const unpacked = mkdtempSync(join(tmpdir(), 'xiaomei-release-'))
  mkdirSync(output, { recursive: true })
  const name = assetName(item)
  const asset = join(output, name)
  let expectedBinary

  if (item.platform === 'win32') {
    const folder = join(release, 'bundle', 'nsis')
    const installer = single(readdirSync(folder).filter((file) => file.endsWith('-setup.exe')), 'NSIS installer')
    copyFileSync(join(folder, installer), asset)
    const defaultSevenZip = join(process.env.ProgramFiles, '7-Zip', '7z.exe')
    const sevenZip = existsSync(defaultSevenZip) ? defaultSevenZip : '7z'
    run(sevenZip, ['x', '-y', '-o' + unpacked, asset])
    expectedBinary = join(release, 'app.exe')
  } else {
    const folder = join(release, 'bundle', 'macos')
    const app = single(readdirSync(folder).filter((file) => file.endsWith('.app')), 'macOS app')
    run('ditto', ['-c', '-k', '--sequesterRsrc', '--keepParent', join(folder, app), asset])
    run('ditto', ['-x', '-k', asset, unpacked])
    const infoPlist = join(folder, app, 'Contents', 'Info.plist')
    const executable = run('/usr/libexec/PlistBuddy', ['-c', 'Print :CFBundleExecutable', infoPlist]).trim()
    expectedBinary = join(folder, app, 'Contents', 'MacOS', executable)
    assert(run('lipo', ['-archs', expectedBinary]).trim() === 'arm64', 'macOS application is not ARM64')
    run('codesign', ['--verify', '--deep', '--strict', join(unpacked, app)])
  }

  const files = dataDirFiles(unpacked)
  const unexpected = files.filter((file) => blockedPath.test(file.replaceAll('\\', '/')) || gpuRuntime.test(basename(file)))
  assert(unexpected.length === 0, 'Unexpected installer contents: ' + unexpected.join(', '))
  for (const [suffix, source] of [
    ['flow.cjs', 'src-tauri/flow.cjs'],
    ['web-extension/manifest.json', 'src-tauri/web-extension/manifest.json'],
    ['playwright-core/package.json', 'node_modules/playwright-core/package.json'],
    ['playwright-core/index.js', 'node_modules/playwright-core/index.js'],
  ]) {
    const actual = single(files.filter(file => file.replaceAll('\\', '/').endsWith('/' + suffix)), suffix)
    assert(sha256(actual) === sha256(join(root, source)), 'Incorrect runtime resource: ' + suffix)
  }
  const embeddedBuild = single(files.filter((file) => basename(file) === 'release-build.json'), 'embedded build record')
  assert(sha256(embeddedBuild) === sha256(join(root, 'src-tauri', 'release-build.json')), 'Build metadata differs inside the installer')
  for (const resource of ['LICENSE', 'THIRD-PARTY-NOTICES.md']) {
    assert(files.some((file) => basename(file) === resource && sha256(file) === sha256(join(root, resource))),
      'Missing or incorrect package resource: ' + resource)
  }
  const appBinary = single(files.filter((file) => basename(file) === basename(expectedBinary)), 'packaged application executable')
  assert(matchesPackagedBinary(expectedBinary, appBinary, item.platform), 'Installer does not contain the executable just built')
  writeJson(join(output, item.suffix + '.json'), {
    ...build, fileName: name, size: statSync(asset).size, sha256: sha256(asset),
  })
}

function manifest() {
  const records = platforms.map((item) => readJson(join(root, item.suffix + '.json')))
  const { version, displayVersion, commit } = records[0]
  const releases = records.map((record, index) => {
    const { platform, arch, artifact } = platforms[index]
    const fileName = assetName(platforms[index])
    const file = join(root, fileName)
    assert(record.commit === commit && record.version === version && record.displayVersion === displayVersion,
      'Platform artifacts were built from different source versions')
    assert(record.tag === tag && record.buildRevision === buildRevision && record.fileName === fileName,
      'Platform artifact metadata does not match this build')
    assert(record.size === statSync(file).size && record.sha256 === sha256(file),
      'Platform artifact integrity check failed: ' + fileName)
    return {
      platform, arch, artifact, version, fileName, size: record.size, sha256: record.sha256,
      downloadUrl: 'https://github.com/' + process.env.GITHUB_REPOSITORY + '/releases/download/' + tag + '/' + fileName,
    }
  })
  writeJson(join(root, 'update.json'), {
    schemaVersion: 2, version, displayVersion, buildRevision, channel: 'stable',
    publishedAt: new Date().toISOString(), notes: [], releases,
  })
}

assert(/^v\d+\.\d+(?:\.\d+)?$/.test(tag), 'Invalid release tag')
assert(Number.isSafeInteger(buildRevision) && buildRevision > 0, 'Invalid build number')
switch (mode) {
  case 'prepare':
    prepare()
    break
  case 'collect':
    collect()
    break
  case 'manifest':
    manifest()
    break
  default:
    throw new Error('Unknown release operation: ' + mode)
}
