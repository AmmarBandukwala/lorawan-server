import { useEffect, useRef } from 'react'
import { load } from 'js-yaml'
import swaggerCssUrl from 'swagger-ui-dist/swagger-ui.css?url'
import swaggerJsUrl from 'swagger-ui-dist/swagger-ui-bundle.js?url'
import openapiSource from '../../../docs/02-api/openapi.yaml?raw'

// The interactive API reference: real Swagger UI, loaded from the bundled
// assets rather than a CDN, so the console works with no internet access.
//
// The bundle is a plain script that attaches to `window`, so it is injected
// client-side in one effect — nothing here touches `document` during render,
// which keeps the component SSR-safe. "Try it out" is deliberately disabled:
// the application API has no CORS, so a browser-issued request would fail in a
// way that reads as a broken API rather than as a deliberate boundary.
export function ApiExplorer() {
  const hostRef = useRef<HTMLDivElement>(null)
  const statusRef = useRef<HTMLParagraphElement>(null)
  const mountedRef = useRef(false)

  useEffect(() => {
    // StrictMode mounts effects twice in development; the reference document
    // must be rendered once.
    if (mountedRef.current) return
    mountedRef.current = true

    const fail = (message: string) => {
      if (statusRef.current) {
        statusRef.current.textContent = `The API reference could not be rendered: ${message}`
      }
    }

    const css = document.createElement('link')
    css.rel = 'stylesheet'
    css.href = swaggerCssUrl
    document.head.appendChild(css)

    const script = document.createElement('script')
    script.src = swaggerJsUrl
    script.onload = () => {
      const swagger = (window as unknown as {
        SwaggerUIBundle?: (options: Record<string, unknown>) => unknown
      }).SwaggerUIBundle
      if (!swagger || !hostRef.current) {
        fail('Swagger UI did not initialise.')
        return
      }
      try {
        swagger({
          spec: load(openapiSource),
          domNode: hostRef.current,
          persistAuthorization: false,
          supportedSubmitMethods: [],
          tryItOutEnabled: false,
          docExpansion: 'list',
          layout: 'BaseLayout',
        })
        statusRef.current?.remove()
      } catch (error) {
        fail(error instanceof Error ? error.message : String(error))
      }
    }
    script.onerror = () => fail('the Swagger UI bundle could not be loaded.')
    document.body.appendChild(script)
  }, [])

  return (
    <div className="docs-api">
      <p className="docs-api-loading" ref={statusRef}>Loading the API reference…</p>
      <div ref={hostRef} />
    </div>
  )
}

export default ApiExplorer
