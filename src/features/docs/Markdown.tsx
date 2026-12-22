import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import type { AnchorHTMLAttributes, ImgHTMLAttributes } from 'react'
import type { ExtraProps } from 'react-markdown'
import { resolveDocImage, resolveDocLink, type DocsPage } from './catalog'

// The markdown renderer for one docs page. Two rewrites make repo markdown
// work inside a single-page app: a relative `.md` link selects that page in
// the blade instead of navigating the browser to a path the SPA does not
// serve, and a relative image path resolves to the bundled asset instead of
// 404ing against the app root. Only real HTML attributes are forwarded, so
// react-markdown's `node` prop never reaches the DOM.
export function Markdown({ page, onSelect }: {
  page: DocsPage
  onSelect: (id: string) => void
}) {
  return (
    <div className="docs-page">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          a: ({ href, title, children }: AnchorHTMLAttributes<HTMLAnchorElement> & ExtraProps) => {
            const target = href ? resolveDocLink(page.id, href) : null
            if (target) {
              return (
                <a
                  className="docs-internal-link"
                  href={`#${target}`}
                  title={title}
                  onClick={(event) => { event.preventDefault(); onSelect(target) }}
                >
                  {children}
                </a>
              )
            }
            const external = !!href && /^(?:https?:)?\/\//i.test(href)
            return (
              <a
                href={href}
                title={title}
                {...(external ? { target: '_blank', rel: 'noreferrer' } : {})}
              >
                {children}
              </a>
            )
          },
          img: ({ src, alt, title }: ImgHTMLAttributes<HTMLImageElement> & ExtraProps) => {
            const bundled = typeof src === 'string' ? resolveDocImage(page.id, src) : null
            return <img src={bundled ?? src} alt={alt ?? ''} title={title} />
          },
        }}
      >
        {page.body}
      </ReactMarkdown>
    </div>
  )
}
