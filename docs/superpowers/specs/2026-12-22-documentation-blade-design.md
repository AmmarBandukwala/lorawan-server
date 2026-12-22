# Documentation blade and single-source documentation

**Date:** 2026-12-22 · **Status:** awaiting approval

## Intent and the why

The console gets a **Docs** blade, and the repository's `docs/` folder becomes
the one place documentation is written. Today the real documentation lives in
`README.md` (566 lines), `ns/README.md` (536) and `mcp/README.md` (375); the UI
has none, and a developer or operator has to leave the console — or read Go
module READMEs — to learn the API or the setup steps. The operator wants the
documentation shipped *with* the product: structured markdown in technical
documentation style (per Microsoft's developer-content style guide), full API
docs in Swagger UI for familiarity, and simple task-based instructions (connect
a gateway, set up a decoder, register a device). The README shrinks to a brief:
what the project is, a quick start, and the hero screenshot.

## Goals

- `docs/` holds the whole product documentation as numbered markdown; the Docs
  blade renders those exact files — one source, two readers (GitHub and the UI).
- A hand-written OpenAPI 3 spec for the ns application API, rendered by real
  Swagger UI inside the blade, with request/response examples per endpoint.
- Getting-started pages that each end with something verified working.
- `README.md` reduced to: brief explanation, hero screenshot, quick start,
  pointer to `docs/`.

## Non-goals

- Documenting the console API (`:8080`). It is unauthenticated and internal —
  it relies on binding to loopback — and publishing it invites operators to
  build on a surface that has no auth story. The ns application API (`:8091`,
  bearer token) is the public contract.
- Live "Try it out" request execution from the blade. The ns API sends no CORS
  headers and the blade runs on the nginx origin, so browser-executed calls
  would fail confusingly; the explorer ships with full examples and copy-ready
  curl instead (`supportedSubmitMethods: []`).
- Docs search, versioning, i18n, and a runtime docs API. A numbered tree and a
  table of contents are enough at this size.
- Rewriting `ns/README.md` and `mcp/README.md` wholesale. Their developer
  content (design goals, milestones, test notes) stays; their operator-facing
  sections move to `docs/` and leave a pointer.

## Constraints

- Offline-first: no CDN. Swagger UI assets come from the `swagger-ui-dist` npm
  package and ship inside the console image.
- The smoke harness SSR-renders components in Node: the Docs view must render
  under `renderToString`, so Swagger UI mounts only client-side (`useEffect`),
  and the docs feature is code-split with `React.lazy`.
- `check-stale-refs.sh` scans markdown for repo path references; every path the
  new docs cite must exist.
- The Docker build copies the whole repo before `npm run build`, so `docs/` is
  available to the bundler in CI and in the image.
- Style: Microsoft developer-content conventions — sentence-case headings,
  imperative steps, "you", tables for parameters, fenced code with language
  tags. Keep the repo's existing plain, honest prose voice.

## Approaches

- **A — docs bundled into the console at build time (chosen):** Vite raw-glob
  imports of `docs/**/*.md`, rendered with `react-markdown` + `remark-gfm`;
  Swagger UI from `swagger-ui-dist` fed by `docs/api/openapi.yaml`. No backend
  surface; docs ship in the static bundle. Cost: a docs edit rebuilds the
  console image — which any UI change already requires.
- **B — api serves docs at runtime:** no rebuild needed, but adds an API
  surface and makes the Docs blade dark exactly when the api service is down
  and the operator most needs the docs.
- **C — separate static site (VitePress/MkDocs):** nicest standalone polish,
  second toolchain and artifact, and the docs sit beside the UI rather than in
  it.

The operator picked A, and picked real Swagger UI over a custom lookalike.

## Design

### The docs tree

```
docs/
  01-getting-started/
    01-installation.md            ← README quick start + "what runs" + verify without hardware
    02-tour-the-console.md        ← the existing screenshots, one short section each
    03-connect-a-gateway.md       ← README "Connect a gateway"
    04-register-a-device.md       ← README "Add a device"
    05-decode-payloads.md         ← README "Turn bytes into readings"
    06-read-the-event-log.md      ← README "Read the event log"
  02-api/
    01-overview.md                ← base URL, bearer auth, id rules, error shape, pagination
    02-event-payloads.md          ← MQTT/webhook event JSON, topic templates incl. {group}
    openapi.yaml                  ← the ns application API (:8091) + GET /status
  03-operations/
    01-configuration.md           ← .env table + NS_* env table (from ns/README)
    02-agent-integration-mcp.md   ← README MCP section + mcp/README running sections
    03-ai-assistant.md            ← README "Ask the network" + GPU + 16k-context notes
    04-before-you-run-this.md     ← README "Operational considerations" + password trap
    05-troubleshooting.md         ← ns/README "Where to look when something is wrong"
  04-contributing.md              ← README Contributing (tests, layout, licensing, credits) + Status
```

Ordering comes from the numeric prefixes; each file's `# H1` is its display
title; the first paragraph under the H1 is the section blurb. No front matter —
the filenames and headings are the manifest, so nothing can drift from the
content.

### The blade

- `View` gains `'Docs'`; the sidebar gains a **Docs** entry (BookOpen icon) in
  the bottom section above Settings — it is reference material, not a network
  view.
- New feature folder `src/features/docs/`:
  - `catalog.ts` — `import.meta.glob('../../../docs/**/*.md', { query: '?raw',
    eager: true })`, sorted by path, parsed into `{ sections: [{ title, pages:
    [{ title, path, body }] }] }`; the `NN-` prefixes are stripped for display.
    Because `openapi.yaml` is not markdown, the catalog also injects one
    synthetic page — `API reference (Swagger UI)`, id `openapi` — as the first
    page of the `02-api` section; selecting it renders `ApiExplorer`.
  - `DocsView.tsx` — two-pane layout: TOC tree left, rendered page right;
    selecting the synthetic `openapi` page renders `ApiExplorer` instead of
    markdown. Code-split via `React.lazy` in `App.tsx`.
  - `Markdown.tsx` — `react-markdown` + `remark-gfm` with `docs-*` classes in
    `App.css` matching the console's design language (tables, code, headings).
  - `ApiExplorer.tsx` — client-only: the two `swagger-ui-dist` files reach the
    bundle through Vite `?url` asset imports (`swagger-ui-dist/swagger-ui-bundle.js?url`,
    `swagger-ui-dist/swagger-ui.css?url`), which emit hashed assets in build and
    serve them in dev — no copy plugin, nothing over 1 MB committed to git.
    The component injects the CSS `<link>` and the `<script>` in an effect, then
    calls `SwaggerUIBundle({ spec, domNode, persistAuthorization: false,
    supportedSubmitMethods: [], tryItOutEnabled: false })`. The spec is
    `docs/02-api/openapi.yaml` imported raw and parsed with `js-yaml` — the
    same file GitHub renders.
- Dependencies: `react-markdown`, `remark-gfm`, `js-yaml`, `swagger-ui-dist`
  (runtime). No new dev dependencies.
- Relative links and images inside docs pages are rewritten at render time:
  a `.md` link that resolves to another catalog page becomes an in-blade page
  selection (never a browser navigation to a path the SPA does not serve), and
  an image path is resolved against a raw-glob map of `docs/**/*.{png,jpg,svg}`
  so screenshots load from the bundle instead of 404ing against the app root.
  Anything else (http(s), mailto, bare anchors) renders as written.

### The OpenAPI spec

OpenAPI 3.0, one file, covering the ns application API: devices (list/create/
get/put/patch/delete), downlink enqueue/cancel/devstatus, session, models CRUD +
decode test, uplinks, events, integrations CRUD + test, and `GET /status`
(no auth). `securitySchemes: bearerAuth` matching `NS_API_TOKEN`. Every
operation carries at least one request and response example drawn from the
handlers' real shapes (`ns/cmd/ns/api_responses.go` and the handler files are
the source of truth), and the error envelope the API actually returns.

### README and module READMEs

- `README.md` keeps: title, the two-paragraph explanation, hero screenshot,
  quick start (condensed), a short "Where the documentation lives" section
  pointing at `docs/` and the Docs blade, and a one-line contributing pointer.
  Everything else moves per the tree above; anchor links inside the repo are
  updated.
- `ns/README.md` keeps developer sections (design goals, layout/roadmap,
  structure conventions, testing, milestones, downlink lifecycle, shared state,
  references) and replaces the moved sections (Application API, running/env
  table, troubleshooting) with pointers into `docs/`.
- `mcp/README.md` keeps developer sections (why it exists, development, guards,
  tests, status); running/how-to sections move to
  `docs/03-operations/02-agent-integration-mcp.md` with pointers left behind.
  The `compose.yaml` comment citing `mcp/README.md` stays valid because the
  file remains.
- `check-stale-refs.sh` gains one scan: a relative markdown link in a `.md`
  file (not a URL, not a bare anchor) must resolve on disk. This is what keeps
  "single source" true after this change instead of only at it.

### Smoke checks

The harness gains checks that: the Docs nav entry exists; the catalog lists
every section and page in order; a markdown page renders its H1 and a table;
a relative `.md` link renders as an in-blade link and a screenshot resolves to
a bundled asset URL; `openapi.yaml` parses, declares the expected operation
count, and contains every route registered in `ns/cmd/ns/api.go` (imported
raw and parsed as text — the spec cannot drift from the router); `ApiExplorer`
SSR-renders its placeholder without touching `window`.

## Calls left to the builder

- Exact page titles and prose polish while migrating (voice: existing repo
  voice + MS conventions). Content moves, it does not get rewritten from
  scratch.
- Whether `02-tour-the-console.md` sits in getting-started (chosen: yes — it is
  the "what do I look at first" page).
- Swagger UI theme tweaks: default theme plus the console's font stack only;
  no deep restyling of a third-party component.
