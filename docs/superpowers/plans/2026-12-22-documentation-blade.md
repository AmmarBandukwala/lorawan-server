# Documentation blade and single-source documentation — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a Docs blade to the console that renders the repository's `docs/` markdown tree (including a Swagger-UI API reference built from a new OpenAPI spec), and move all product documentation out of the three READMEs into `docs/` so it is the single source.

**Architecture:** `docs/` becomes a numbered markdown tree; the console imports those exact files at build time via Vite raw-glob, renders them with `react-markdown` + `remark-gfm`, and renders `docs/02-api/openapi.yaml` with real Swagger UI (`swagger-ui-dist`, client-only mount). No backend changes; the docs feature is code-split with `React.lazy`.

**Tech Stack:** Vite 8 raw/`?url` imports, `react-markdown` 10, `remark-gfm` 4, `js-yaml`, `swagger-ui-dist` 5, POSIX `sh` for the stale-reference guard, existing smoke SSR harness (`npm run smoke`).

**Spec:** `docs/superpowers/specs/2026-12-22-documentation-blade-design.md`

## Global Constraints

- Offline-first: no CDN; every asset ships inside the console bundle.
- The smoke harness SSR-renders components in Node: every new component must render under `renderToString` — Swagger UI mounts only inside `useEffect`.
- Style: Microsoft developer-content conventions (sentence-case headings, imperative steps, "you", tables for parameters, fenced code with language tags) in the repo's existing plain prose voice. Content moves; it is not rewritten from scratch.
- `README.md` ends at: brief explanation, hero screenshot, condensed quick start, pointer to `docs/`, one-line contributing pointer.
- `check-stale-refs.sh` runs from the repo root and must print `stale references: none` at the end of every task.
- Commit messages: short imperative subject, lowercase after the first word (repo style, e.g. "Carry the device group on published integration events").
- No new dev dependencies; runtime deps are exactly `react-markdown`, `remark-gfm`, `js-yaml`, `swagger-ui-dist` (+ `@types/js-yaml` as the one dev exception, for the spec parser).

## Review Focus

- A relative markdown link that points at a moved or renamed file — the guard must fail the build, not leave a dead link in the shipped docs (Task 1, mutation-checked).
- The Docs blade under the SSR smoke harness — `ApiExplorer` must not touch `window`/`document` during `renderToString`; the shell must render its Suspense fallback (Task 3, Task 2).
- A relative `.md` link clicked inside the blade must switch pages in-app, not navigate the browser to a path the SPA does not serve (Task 2).
- A screenshot referenced from a docs page must load from the bundle, not 404 against the app root (Task 2).
- The OpenAPI spec drifting from the real router — a new endpoint missing from the docs must fail the smoke suite (Task 3, pinned against `ns/cmd/ns/api.go` text).

---

### Task 1: Getting-started docs tree + markdown-link guard

**Files:**
- Create: `docs/01-getting-started/01-installation.md`, `02-tour-the-console.md`, `03-connect-a-gateway.md`, `04-register-a-device.md`, `05-decode-payloads.md`, `06-read-the-event-log.md`
- Modify: `README.md`, `check-stale-refs.sh`

**Interfaces:**
- Consumes: nothing.
- Produces: the `docs/01-getting-started/` section the catalog (Task 2) globs; page H1s are the display titles: "Install and start the stack", "Tour the console", "Connect a gateway", "Register a device", "Decode payloads with a device model", "Read the event log". The guard's scan 3 (relative markdown links resolve on disk) every later task re-runs.

- [ ] **Step 1: Add scan 3 to `check-stale-refs.sh`**

After scan 2, before the `for out in` loop, add a third scan writing `/tmp/stale-links.$$`: for every `.md` file in `$files`, extract `](target)` link targets with `grep -noE '\]\([^)]+\)'`; skip targets starting with `http://`, `https://`, `mailto:`, or `#`; strip a `#…` anchor suffix and an optional `"…"` title; skip what remains if empty; report `stale markdown link: <target>` unless `[ -e "$(dirname "$f")/$target" ]`. Add `/tmp/stale-links.$$` to the `for out in` list and the `rm -f` line.

- [ ] **Step 2: Verify the guard fails on a planted bad link and passes without it**

Create a scratch `docs/stale-probe.md` containing `[x](01-getting-started/nope.md)`; run `sh check-stale-refs.sh` from the repo root; expect exit 1 and a line naming `stale markdown link`. Delete the probe; re-run; expect `stale references: none`.

- [ ] **Step 3: Write the six getting-started pages**

Move content out of `README.md` (source sections in parentheses — keep the substance, apply the style conventions, and make each page end with what the operator should now see working):

| Page | From README | Notes |
|---|---|---|
| `01-installation.md` | Quick start + "What runs" + "Verify without radio hardware" | Prerequisites, `docker compose up`, what each service is, the no-hardware verification |
| `02-tour-the-console.md` | new | One short section per screenshot in `docs/screenshots/` (`![alt](../screenshots/<name>.png)`): overview, devices, device detail, gateways, events, models, agents |
| `03-connect-a-gateway.md` | "Connect a gateway" | Both transports and their endpoints |
| `04-register-a-device.md` | "Add a device" | Console form and API route |
| `05-decode-payloads.md` | "Turn bytes into readings" | Device models and formatters |
| `06-read-the-event-log.md` | "Read the event log" | Event kinds, filters, the curl examples |

Cross-link between pages with relative `.md` links (e.g. the tour links `03-connect-a-gateway.md`) — the guard from Step 1 must pass on all of them.

- [ ] **Step 4: Slim `README.md` to pointers**

Delete the five moved sections and "Verify without radio hardware"; keep title, intro, hero, Quick start. In place of the deleted block add a "## Where the documentation lives" section: one paragraph naming `docs/` as the single source (rendered in the console's Docs blade), a bulleted list of the planned tree (`docs/01-getting-started/` … `docs/04-contributing.md`, noting the not-yet-moved sections still live in this README and the module READMEs until later tasks land), and update the "## Contents" list to match.

- [ ] **Step 5: Verify**

`sh check-stale-refs.sh` → `stale references: none`. `grep -rn "README.md#" --include='*.md' --include='*.yaml' --include='*.yml' . | grep -v node_modules` → no hits pointing at deleted anchors (fix any by pointing at the new page file).

- [ ] **Step 6: Commit**

```bash
git add docs/01-getting-started README.md check-stale-refs.sh
git commit -m "Move getting-started documentation into docs/ and guard markdown links"
```

---

### Task 2: Docs blade — catalog, renderer, wiring

**Files:**
- Create: `src/features/docs/catalog.ts`, `src/features/docs/Markdown.tsx`, `src/features/docs/DocsView.tsx`
- Modify: `src/features/network/types.ts` (View union), `src/App.tsx` (navigation, lazy render branch, page description), `src/App.css` (docs styles), `smoke/entry.tsx`
- `package.json` / `package-lock.json` via `npm install react-markdown remark-gfm`

**Interfaces:**
- Consumes: the `docs/` tree from Task 1.
- Produces (Task 3 builds on these exact names):

```ts
// src/features/docs/catalog.ts
export interface DocsPage { id: string; title: string; blurb: string; body: string }
export interface DocsSection { id: string; title: string; pages: DocsPage[] }
export const docsSections: DocsSection[]
export const docImages: Record<string, string>            // "docs/screenshots/x.png" -> bundled URL
export function resolveDocLink(fromPageId: string, href: string): string | null

// src/features/docs/Markdown.tsx
export function Markdown(props: { page: DocsPage; onSelect: (id: string) => void }): JSX.Element

// src/features/docs/DocsView.tsx — default export too, for React.lazy
export function DocsView(): JSX.Element
```

Page `id` is the repo-relative path (`docs/01-getting-started/01-installation.md`). Section `id` is the folder name (`01-getting-started`); a root-level `docs/NN-name.md` becomes its own single-page section whose id is the file name and whose title is the file's H1.

- [ ] **Step 1: Install the renderers**

`npm install react-markdown remark-gfm` (runtime deps only).

- [ ] **Step 2: Write the failing smoke checks** in `smoke/entry.tsx` (follow the file's existing `check`/`assert` style):

- `check('the sidebar offers the Docs blade', shell, '>Docs<')` — against the existing `shell`.
- Catalog shape: `docsSections.map(s => s.id)` equals `['01-getting-started']`; its pages are the six files in path order; every page has a non-empty `title` and `blurb`; the installation page's title is `Install and start the stack`.
- `renderToString(h(DocsView))` contains the first page's H1 text (`Install and start the stack`) and the TOC entry `Tour the console`.
- `renderToString(h(Markdown, { page: tourPage, onSelect: noop }))` contains `<img` with `alt="The network overview"` and a `src` that is not a raw relative `../screenshots/` path, and contains `docs-internal-link` (the tour page's relative `.md` link).
- A table renders: the installation page (which has the compose services table) produces `<table`.
- The view renders standalone: `renderToString(h(DocsView))` length > 1000 (the App shell keeps `DocsView` behind `React.lazy`, so the shell check is only the nav entry above).

- [ ] **Step 3: Run smoke to verify it fails**

`npm run smoke` → FAIL: cannot resolve `../src/features/docs/catalog`.

- [ ] **Step 4: Implement `catalog.ts`**

```ts
const rawPages = import.meta.glob<{ default: string }>(
  '../../../docs/**/*.md', { query: '?raw', import: 'default', eager: true })
const rawImages = import.meta.glob<string>(
  '../../../docs/**/*.{png,jpg,jpeg,svg}', { eager: true })
```

Normalize every glob key by stripping the leading `../../../` so ids and image keys are repo-relative (`docs/...`). `docImages` maps normalized key → module default URL (unwrap `(mod as { default: string }).default`). Build sections: sort keys by path; a path under `docs/<folder>/` joins section `<folder>`, a root-level `docs/<file>.md` becomes its own section. Strip `NN-` prefixes for display titles; section titles come from `const SECTION_TITLES: Record<string, string> = { '01-getting-started': 'Getting started', '02-api': 'API', '03-operations': 'Operations' }` with a fallback that replaces dashes with spaces and sentence-cases. Page title = first `# ` heading; blurb = first non-empty paragraph after it (markdown stripped of `**`/backticks is fine); body = the whole file. `resolveDocLink`: return `null` for absolute URLs, `mailto:`, `//`, and bare `#…`; otherwise resolve `href` relative to the directory of `fromPageId` (normalize `.`/`..` segments) and return the id if it names a catalog page, else `null`.

- [ ] **Step 5: Implement `Markdown.tsx`**

`ReactMarkdown` with `remarkPlugins={[remarkGfm]}` and a `components` map:
- `a`: `const target = resolveDocLink(page.id, href)`; when non-null render `<a className="docs-internal-link" href={'#' + target} onClick={(e) => { e.preventDefault(); onSelect(target) }}>`; otherwise render the anchor as written (`target="_blank" rel="noreferrer"` for http(s)).
- `img`: resolve `src` relative to `page.id` the same way and look it up in `docImages`; render with the bundled URL when found, the original src otherwise; keep `alt`.

- [ ] **Step 6: Implement `DocsView.tsx`**

`useState` holding the selected page id, defaulting to the first page of the first section. Layout: `<div className="docs-layout">` with `<nav className="docs-toc">` (section title, then one `<button className="docs-toc-page">` per page, `is-active` on the selection, label = page title) and `<article className="docs-content">` rendering `<Markdown page={…} onSelect={setSelected} />`. No `window`/`document` access outside effects.

- [ ] **Step 7: Wire the blade into the app**

- `types.ts`: `View` union gains `| 'Docs'`.
- `App.tsx`: import `BookOpen` from lucide-react and `const DocsView = lazy(() => import('./features/docs/DocsView'))`; in `sidebar-bottom` add a nav button **above** the Settings button (`<BookOpen size={17} />` + `<span>Docs</span>`, same `nav-item`/`active` pattern); add `Docs: 'Product documentation: setup, API reference, and operations.'` to `pageDescription`; add the render branch `{view === 'Docs' && <Suspense fallback={<div className="docs-loading">Loading the documentation…</div>}><DocsView />}`.
- `App.css`: `docs-*` rules matching the console's design language — two-column `.docs-layout` (TOC ~220px, content fluid, stacks under 900px), `.docs-toc` buttons like `nav-item` but smaller, `.docs-content` typography (h1/h2/h3 scale, readable line length, bordered tables with header background, `pre` blocks on the code surface color, `.docs-internal-link` styled like other links).

- [ ] **Step 8: Run smoke, build, lint**

`npm run smoke` → all checks pass (previous 355 + the new ones). `npm run build` and `npm run lint` → exit 0.

- [ ] **Step 9: Commit**

```bash
git add src/features/docs src/App.tsx src/App.css src/features/network/types.ts smoke/entry.tsx package.json package-lock.json
git commit -m "Render the docs tree in a Docs blade"
```

---

### Task 3: API reference — OpenAPI spec + Swagger UI explorer

**Files:**
- Create: `docs/02-api/01-overview.md`, `docs/02-api/02-event-payloads.md`, `docs/02-api/openapi.yaml`, `src/features/docs/ApiExplorer.tsx`
- Modify: `src/features/docs/catalog.ts` (inject synthetic page), `src/features/docs/DocsView.tsx` (render branch), `ns/README.md` (Application API section → pointer), `smoke/entry.tsx`
- `package.json` via `npm install js-yaml swagger-ui-dist && npm install -D @types/js-yaml`

**Interfaces:**
- Consumes: `DocsPage`/`DocsSection`/`docsSections`/`resolveDocLink` from Task 2.
- Produces: a synthetic catalog page `{ id: 'openapi', title: 'API reference (Swagger UI)', blurb: …, body: '' }` injected as the **first** page of section `02-api`; `ApiExplorer` (default export too, though DocsView imports it eagerly inside the lazy DocsView chunk).

- [ ] **Step 1: Install the explorer's dependencies**

`npm install js-yaml swagger-ui-dist && npm install -D @types/js-yaml`.

- [ ] **Step 2: Write the failing smoke checks**

- `import openapiSource from '../docs/02-api/openapi.yaml?raw'` and `import apiGo from '../ns/cmd/ns/api.go?raw'`; parse the spec with `load` from js-yaml.
- Spec basics: `spec.openapi` starts with `3.`, `spec.info.title` names Fieldnode, `spec.components.securitySchemes.bearerAuth` is `{ type: 'http', scheme: 'bearer' }`.
- Operation count: total operations across `spec.paths` is exactly **25** (24 token-API routes + `GET /status`).
- Router pin: every `mux.HandleFunc("<METHOD> <path>"` in `apiGo` (regex `/"(GET|POST|PUT|PATCH|DELETE) (\/api\/v1[^"]*)"/g`) exists in `spec.paths` with that method — Go's `{dev_eui}`/`{model_id}`/`{id}` placeholders are spelled identically in OpenAPI, so compare strings directly.
- `renderToString(h(ApiExplorer))` contains `Loading the API reference` and does **not** contain `swagger-ui-bundle` (no script injection server-side).
- Catalog: `docsSections.map(s => s.id)` now equals `['01-getting-started', '02-api']` (update the Task 2 assertion), and the `02-api` section's first page id is `openapi`; the `01-overview` page renders its H1 through `Markdown`.

- [ ] **Step 3: Run smoke to verify it fails**

`npm run smoke` → FAIL: cannot resolve `../docs/02-api/openapi.yaml?raw`.

- [ ] **Step 4: Write `docs/02-api/openapi.yaml`**

OpenAPI 3.0, hand-written, covering the ns application API. Source of truth for every schema and status code: `ns/cmd/ns/api.go` (routes, request bodies), `ns/cmd/ns/api_views.go` (response structs), `ns/cmd/ns/api_devices.go`, `api_models.go`, `api_events.go`, `api_integrations.go` (per-resource shapes and statuses), `api_responses.go` (error envelope), `ns/cmd/ns/status.go` (`/status`).

Fixed contract facts: `servers` list `http://localhost:8091` (all `/api/v1/*`) and `http://localhost:8090` (`GET /status` only, via a per-operation `servers` override, `security: []`). Global `security: [{ bearerAuth: [] }]`. Error envelope is `{"error": "<sentence>"}` — model it once as `components.responses.Error` with the right status codes per operation (400/401/404/409/503 as the handlers return). Every operation gets at least one `example` per request/response body, drawn from the real shapes (e.g. downlink request `{"f_port": 10, "data": "deadbeef", "confirmed": false}` → 202 `{"dev_eui": "0011223344556677", "queued": true, "f_port": 10, "confirmed": false, "explanation": …}`). Key semantics to state in operation descriptions: 202 means queued not sent; `PATCH` omitted-means-leave-alone; keys are never returned; `GET /events` `kind` filter vocabulary; 503 when the in-memory store cannot serve models/events/integrations.

- [ ] **Step 5: Write the two API prose pages**

`01-overview.md` ("API overview"): base URLs and ports, `NS_API_TOKEN` bearer auth (16-char minimum, API disabled when unset), the error-envelope convention, and curl examples — content moves from `ns/README.md` "Application API" (downlink/session/cancel, PATCH semantics, event-history reading). `02-event-payloads.md` ("Event payloads"): the event JSON the dispatcher publishes (fields incl. `group` with `omitempty`), MQTT topic templates with `{dev_eui}`/`{kind}`/`{group}` and the sanitizer rules (`/`, `+`, `#`, space → `-`; ungrouped → `unknown`), webhook delivery/retry policy — from `ns/README.md` and the webhook/MQTT sections.

- [ ] **Step 6: Implement `ApiExplorer.tsx`**

```ts
import swaggerCssUrl from 'swagger-ui-dist/swagger-ui.css?url'
import swaggerJsUrl from 'swagger-ui-dist/swagger-ui-bundle.js?url'
import openapiSource from '../../../docs/02-api/openapi.yaml?raw'
```

Render `<div className="docs-api"><p className="docs-api-loading">Loading the API reference…</p><div ref={hostRef} /></div>`; in one `useEffect`: append the CSS `<link>` to `document.head`, then a `<script src={swaggerJsUrl}>` whose `onload` calls `(window as any).SwaggerUIBundle({ spec: load(openapiSource), domNode: hostRef.current, persistAuthorization: false, supportedSubmitMethods: [], tryItOutEnabled: false, docExpansion: 'list', layout: 'BaseLayout' })` and on failure replaces the loading paragraph with the error text. Guard against double-mount (StrictMode) by tracking the injected node.

- [ ] **Step 7: Inject the synthetic page and branch in DocsView**

In `catalog.ts`, after building sections, unshift into the `02-api` section: `{ id: 'openapi', title: 'API reference (Swagger UI)', blurb: 'Every application-API endpoint with request and response examples.', body: '' }`. In `DocsView`, when the selected page id is `openapi`, render `<ApiExplorer />` instead of `<Markdown …>`.

- [ ] **Step 8: Point `ns/README.md` at the docs**

Replace the body of its "## Application API" section (through "### Editing a device without its keys") with a two-line pointer to `docs/02-api/01-overview.md` and `docs/02-api/02-event-payloads.md`, keeping the section heading so the roadmap table's references still read.

- [ ] **Step 9: Verify**

`npm run smoke` → all pass. `npm run build` + `npm run lint` → exit 0; confirm the build output contains a `swagger-ui-bundle` asset. `sh check-stale-refs.sh` → none.

- [ ] **Step 10: Commit**

```bash
git add docs/02-api src/features/docs ns/README.md smoke/entry.tsx package.json package-lock.json
git commit -m "Document the application API with an OpenAPI spec and Swagger UI"
```

---

### Task 4: Operations docs migration

**Files:**
- Create: `docs/03-operations/01-configuration.md`, `02-agent-integration-mcp.md`, `03-ai-assistant.md`, `04-before-you-run-this.md`, `05-troubleshooting.md`
- Modify: `README.md` (drop moved sections), `ns/README.md` (env table + troubleshooting → pointers), `mcp/README.md` (running sections → pointers), `smoke/entry.tsx` (catalog expectation)

**Interfaces:**
- Consumes: the catalog and guard from Tasks 1–2.
- Produces: the `03-operations` section; H1s: "Configuration reference", "Agent integration (MCP)", "Ask the network with a local model", "Before you run this in production", "Troubleshooting".

- [ ] **Step 1: Write the five operations pages**

| Page | From |
|---|---|
| `01-configuration.md` | `ns/README.md` "Running the network server" env-var table + `README.md` `.env` variables (Postgres, `NS_API_TOKEN`, `NETWORK_NET_ID`, region) — one table per audience (ns process vs compose `.env`) |
| `02-agent-integration-mcp.md` | `README.md` "Agent integration (MCP)" + `mcp/README.md` "Running it" through "The console's Agents page" (stdio, HTTP, compose, profiles) |
| `03-ai-assistant.md` | `README.md` "Ask the network" incl. "What to expect from a local model", "Adding a GPU", "The context window has to be 16k" |
| `04-before-you-run-this.md` | `README.md` "Operational considerations" incl. "The password trap" |
| `05-troubleshooting.md` | `ns/README.md` "Where to look when something is wrong" symptom table (keep the source-path references — the guard validates them) |

- [ ] **Step 2: Slim the three READMEs**

`README.md`: delete the MCP, "Ask the network", and "Operational considerations" sections; extend the "Where the documentation lives" list to mark those pages as moved. `ns/README.md`: replace the env table inside "Running the network server" and the whole "Where to look when something is wrong" section with pointers into `docs/03-operations/`. `mcp/README.md`: replace "Running it" through "The console's Agents page" with a pointer to `docs/03-operations/02-agent-integration-mcp.md`, keeping "Why it exists" and everything after "The tools".

- [ ] **Step 3: Update the smoke catalog expectation**

`docsSections.map(s => s.id)` now equals `['01-getting-started', '02-api', '03-operations']`; assert the operations section has five pages in order.

- [ ] **Step 4: Verify**

`sh check-stale-refs.sh` → none. `npm run smoke` → all pass. `npm run build` + `npm run lint` → exit 0.

- [ ] **Step 5: Commit**

```bash
git add docs/03-operations README.md ns/README.md mcp/README.md smoke/entry.tsx
git commit -m "Move operations documentation into docs/"
```

---

### Task 5: Contributing page + final README

**Files:**
- Create: `docs/04-contributing.md`
- Modify: `README.md` (final form), `smoke/entry.tsx`

**Interfaces:**
- Consumes: catalog root-file rule from Task 2.
- Produces: the final `README.md` and the `04-contributing` single-page section (H1 "Contributing").

- [ ] **Step 1: Write `docs/04-contributing.md`**

Move `README.md` "Contributing" (Tests, Layout, Licensing, Credits) and "Status" into it, sentence-case headings, keep every path reference (guard validates).

- [ ] **Step 2: Rewrite `README.md` to its final form**

Title, the two-paragraph explanation, hero screenshot (`docs/screenshots/overview.png`), a condensed Quick start (compose up + first verification), "Where the documentation lives" (full tree, `docs/` named as the single source, the Docs blade named), and a one-line pointer: contributions and project status live in `docs/04-contributing.md`. Nothing else.

- [ ] **Step 3: Update the smoke catalog expectation**

Section ids now equal `['01-getting-started', '02-api', '03-operations', '04-contributing.md']`; the last section has one page titled `Contributing`.

- [ ] **Step 4: Verify the whole tree**

`sh check-stale-refs.sh` → none. `cd api && go test -count=1 ./... && cd ../mcp && go test -count=1 ./... && cd ../ns && go test -count=1 ./...` → all exit 0. `npm run build`, `npm run lint`, `npm run smoke` → exit 0.

- [ ] **Step 5: Commit**

```bash
git add docs/04-contributing.md README.md smoke/entry.tsx
git commit -m "Finish the docs migration and reduce the README to a brief"
```
