import assert from 'node:assert/strict'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import test from 'node:test'

const root = new URL('../', import.meta.url)
const guide = new URL('docs/README.md', root)
const contents = url => readFileSync(url, 'utf8')

test('assistant entry points link to shared rules and navigation', () => {
  for (const file of ['README.md', 'GEMINI.md', 'CLAUDE.md', '.github/copilot-instructions.md', '.cursor/rules/project.mdc']) {
    const url = new URL(file, root)
    const links = Array.from(contents(url).matchAll(/\]\(([^)]+)\)/g), match => new URL(match[1], url).href)
    for (const target of ['AGENTS.md', 'docs/README.md']) {
      assert.ok(links.includes(new URL(target, root).href), file + ' missing ' + target)
    }
  }
})

test('navigation links resolve and cover all Markdown specs', () => {
  const links = new Set()
  for (const [, path] of contents(guide).matchAll(/\]\(([^)]+)\)/g)) {
    const url = new URL(path, guide)
    if (url.protocol !== 'file:') continue
    const entry = statSync(url)
    assert.ok(url.pathname.endsWith('/') ? entry.isDirectory() : entry.isFile(), path)
    links.add(url.href)
  }
  for (const name of readdirSync(new URL('specs/', guide))) {
    if (name.endsWith('.md')) assert.ok(links.has(new URL('specs/' + name, guide).href), name)
  }
})

test('module table points to existing source and test files', () => {
  const table = contents(guide).split('## 模块边界')[0]
  const rows = table.split(/\r?\n/).filter(line => line.startsWith('| ')).slice(2)
  assert.ok(rows.length > 0)
  for (const row of rows) {
    const cells = row.split('|').slice(2, -1)
    assert.equal(cells.length, 3, row)
    cells.forEach((cell, index) => {
      const base = ['src/', 'src-tauri/src/', 'tests/'][index]
      for (const path of cell.trim().split('、')) {
        assert.ok(statSync(new URL(base + path, root)).isFile(), path)
      }
    })
  }
})
