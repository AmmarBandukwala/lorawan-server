import { useState } from 'react'
import { docsSections } from './catalog'
import { Markdown } from './Markdown'
import { ApiExplorer } from './ApiExplorer'

// The Docs blade: table of contents on the left, the selected page on the
// right. The catalog is fixed at build time, so selecting a page is local
// state and nothing here fetches.
export function DocsView() {
  const allPages = docsSections.flatMap((section) => section.pages)
  const [selected, setSelected] = useState(allPages[0]?.id ?? '')
  const page = allPages.find((candidate) => candidate.id === selected) ?? allPages[0]

  return (
    <div className="docs-layout">
      <nav className="docs-toc" aria-label="Documentation contents">
        {docsSections.map((section) => (
          <div key={section.id} className="docs-toc-section">
            <b>{section.title}</b>
            {section.pages.map((docPage) => (
              <button
                key={docPage.id}
                className={`docs-toc-page ${docPage.id === page?.id ? 'is-active' : ''}`}
                onClick={() => setSelected(docPage.id)}
              >
                {docPage.title}
              </button>
            ))}
          </div>
        ))}
      </nav>
      <article className="docs-content">
        {page && (page.id === 'openapi'
          ? <ApiExplorer />
          : <Markdown page={page} onSelect={setSelected} />)}
      </article>
    </div>
  )
}

export default DocsView
