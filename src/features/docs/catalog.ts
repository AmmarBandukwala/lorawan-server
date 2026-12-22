// The docs catalog: the repository's docs/ tree, read at build time.
//
// The markdown files in docs/ are the single source of documentation — the
// same files GitHub renders are the files the Docs blade renders. The tree is
// the manifest: numeric prefixes order sections and pages, each file's `# H1`
// is its display title, and the first paragraph under it is the section
// blurb. No front matter, so nothing can drift from the content.
//
// docs/superpowers/ is excluded: plans and specs are design records, not
// product documentation.

export interface DocsPage {
  /** Repo-relative path, e.g. `docs/01-getting-started/01-installation.md`. */
  id: string
  /** The page's `# H1`. */
  title: string
  /** First paragraph after the H1, as plain text. */
  blurb: string
  /** The whole markdown source. */
  body: string
}

export interface DocsSection {
  /** Folder name (`01-getting-started`) or root file name (`04-contributing.md`). */
  id: string
  title: string
  pages: DocsPage[]
}

const rawPages = import.meta.glob<string>(
  ['../../../docs/**/*.md', '!../../../docs/superpowers/**'],
  { query: '?raw', import: 'default', eager: true },
)

const rawImages = import.meta.glob<string | { default: string }>(
  '../../../docs/**/*.{png,jpg,jpeg,svg}',
  { eager: true },
)

// Glob keys are relative to this file; ids and image keys are repo-relative.
const repoPath = (key: string) => key.replace(/^(\.\.\/)+/, '')

export const docImages: Record<string, string> = {}
for (const [key, value] of Object.entries(rawImages)) {
  docImages[repoPath(key)] = typeof value === 'string' ? value : value.default
}

const SECTION_TITLES: Record<string, string> = {
  '01-getting-started': 'Getting started',
  '02-api': 'API',
  '03-operations': 'Operations',
}

// Title Case for every heading: the table of contents, the documents' own
// headings, and the UI's headers and titles all follow it. Every word is
// capitalised except articles, coordinating conjunctions, and short
// prepositions when they sit inside the heading — first and last word are
// always capitalised. Words that already carry capitals (DevEUI, MCP,
// Swagger UI), words inside code spans (`.env`), and digit-led tokens
// (16k) are left exactly as written.
const SMALL_WORDS = new Set([
  'a', 'an', 'and', 'as', 'at', 'but', 'by', 'for', 'from', 'if', 'in',
  'into', 'nor', 'of', 'on', 'or', 'per', 'so', 'the', 'to', 'up', 'via',
  'with', 'yet',
])

function titleCase(heading: string): string {
  const words = heading.trim().split(/\s+/)
  return words
    .map((word, i) => {
      const bare = word.toLowerCase().replace(/[^a-z0-9]/g, '')
      if (i > 0 && i < words.length - 1 && SMALL_WORDS.has(bare)) return word
      if (word.includes('`') || /^[0-9]/.test(word)) return word
      const first = word.search(/[A-Za-z]/)
      if (first < 0) return word
      if (word !== word.toLowerCase()) return word
      return word.slice(0, first) + word[first].toUpperCase() + word.slice(first + 1)
    })
    .join(' ')
}

function prettify(name: string): string {
  const words = name.replace(/^\d+-/, '').replace(/-/g, ' ')
  return words.charAt(0).toUpperCase() + words.slice(1)
}

function parsePage(id: string, body: string): DocsPage {
  const lines = body.split(/\r?\n/)
  let title = titleCase(prettify(id.split('/').pop() ?? id))
  let blurb = ''
  const h1 = lines.findIndex((line) => line.startsWith('# '))
  if (h1 >= 0) {
    title = titleCase(lines[h1].slice(2).trim())
    for (const line of lines.slice(h1 + 1)) {
      const text = line.trim()
      if (!text || text.startsWith('#') || text.startsWith('![')) continue
      blurb = text
        .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
        .replace(/[*`]/g, '')
      break
    }
  }
  return { id, title, blurb, body }
}

const byPath = Object.keys(rawPages).map(repoPath).sort()

const sectionOrder: string[] = []
const sectionsById = new Map<string, DocsSection>()
const pageIds = new Set<string>()

for (const id of byPath) {
  const page = parsePage(id, rawPages[`../../../${id}`] ?? '')
  pageIds.add(id)
  // A root-level docs/NN-name.md is its own single-page section; anything in
  // a folder joins that folder's section.
  const dir = id.slice(0, id.lastIndexOf('/'))
  const sectionId = dir === 'docs' ? id.slice(id.lastIndexOf('/') + 1) : dir.slice(dir.lastIndexOf('/') + 1)
  let section = sectionsById.get(sectionId)
  if (!section) {
    const title = dir === 'docs'
      ? page.title
      : titleCase(SECTION_TITLES[sectionId] ?? prettify(sectionId))
    section = { id: sectionId, title, pages: [] }
    sectionsById.set(sectionId, section)
    sectionOrder.push(sectionId)
  }
  section.pages.push(page)
}

export const docsSections: DocsSection[] = sectionOrder.map((id) => sectionsById.get(id)!)

// The Swagger UI page is not a markdown file — it is a renderer over
// openapi.yaml — but it belongs at the top of the API section's table of
// contents, so it joins the catalog as a synthetic page. An empty body is
// honest: there is no markdown behind it.
const apiSection = sectionsById.get('02-api')
if (apiSection) {
  apiSection.pages.unshift({
    id: 'openapi',
    title: titleCase('API reference (Swagger UI)'),
    blurb: 'Every application-API endpoint with request and response examples.',
    body: '',
  })
}

// Resolve a reference written inside one page against that page's directory.
// Returns the repo-relative path, or null for anything that is not a path
// (absolute URLs, mailto, bare anchors).
function resolveRelative(fromPageId: string, ref: string): string | null {
  if (/^(?:https?:|mailto:|\/\/|#)/i.test(ref)) return null
  const dir = fromPageId.slice(0, fromPageId.lastIndexOf('/'))
  const out: string[] = dir ? dir.split('/') : []
  for (const segment of ref.split('/')) {
    if (segment === '' || segment === '.') continue
    if (segment === '..') out.pop()
    else out.push(segment)
  }
  return out.join('/')
}

/** The catalog page a relative `.md` link points at, or null. */
export function resolveDocLink(fromPageId: string, href: string): string | null {
  const path = resolveRelative(fromPageId, href.split('#')[0])
  return path && pageIds.has(path) ? path : null
}

/** The bundled asset URL for a relative image reference, or null. */
export function resolveDocImage(fromPageId: string, src: string): string | null {
  const path = resolveRelative(fromPageId, src)
  return path && path in docImages ? docImages[path] : null
}
