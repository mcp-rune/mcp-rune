// guide-blocks — how a guide page is read into fenced code blocks, shared by
// every script that reads the guides' code (dualize.mjs, check-fences.mjs), so
// they agree on which fences exist, where each starts, and what its meta says.

import { readdirSync } from 'node:fs'
import { basename } from 'node:path'

// A fence opens with three or more backticks, a language tag and meta, and
// closes on a line of the same backticks alone, so a shorter fence nested in
// a `markdown` block stays part of its body. Line numbers are zero-based:
// `startLine` is the opening fence, `endLine` the closing one, and the body
// runs from `startLine + 1` up to `endLine`.
export function parseBlocks(markdown) {
  const lines = markdown.split('\n')
  const blocks = []
  let i = 0
  while (i < lines.length) {
    const open = /^(`{3,})([A-Za-z0-9_+-]*)(.*)$/.exec(lines[i])
    if (!open) {
      i += 1
      continue
    }
    const fence = open[1]
    const startLine = i
    i += 1
    const bodyStart = i
    while (i < lines.length && !lines[i].startsWith(fence)) {
      if (new RegExp(`^${fence}\\s*$`).test(lines[i])) break
      i += 1
    }
    blocks.push({
      fence,
      lang: (open[2] || '').toLowerCase(),
      meta: (open[3] || '').trim(),
      body: lines.slice(bodyStart, i).join('\n'),
      startLine,
      endLine: i
    })
    i += 1
  }
  return blocks
}

// The meta after the language tag is a list of `key=value` pairs; a value is
// bare or quoted. `file=src/models/book.ts check=skip reason=member` reads as
// `{ file: 'src/models/book.ts', check: 'skip', reason: 'member' }`.
export function parseMeta(meta) {
  const out = {}
  if (!meta) return out
  const pair = /(\w+)=(?:"([^"]*)"|'([^']*)'|(\S+))/g
  let match
  while ((match = pair.exec(meta)) !== null) {
    out[match[1]] = match[2] ?? match[3] ?? match[4]
  }
  return out
}

// The meta with its `file=` pair taken out, every other key kept as written.
export function metaWithoutFile(meta) {
  return (meta || '')
    .replace(/(^|\s)file=(?:"[^"]*"|'[^']*'|\S+)/, '')
    .replace(/\s+/g, ' ')
    .trim()
}

// Every guide page under the root, as paths relative to it, sorted. Index
// pages hold no examples and are not read.
export function listGuides(guidesRoot) {
  return readdirSync(guidesRoot, { recursive: true })
    .filter((file) => file.endsWith('.md') && basename(file) !== 'index.md')
    .sort()
}

// A page's slug is its file name without `.md`, as `--guide=<slug>` names it.
export function guideSlug(filename) {
  return basename(filename).replace(/\.md$/, '')
}
