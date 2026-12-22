/**
 * A list the panel re-reads after every write.
 *
 * The device-model and destination panels need exactly the same thing: a first
 * read on mount, a reload when an editor closes, and three states the render
 * has to tell apart — not yet loaded, loaded with a failure to show, and
 * loaded with content.
 *
 * The failure path is the part worth centralising. A console without a network
 * server — or one whose database cannot hold the records — answers 503, and
 * saying so beats an empty list, which would read as "nobody has configured
 * one yet": a different claim that happens to look identical.
 */
import { useCallback, useEffect, useState } from 'react'

import { failureMessage } from '../control/http'

export type ReloadableList<T> = {
  items: T[]
  /** Why the last read failed, or '' when it did not. */
  loadError: string
  /** Whether the first read has finished, success or not. */
  loaded: boolean
  /** Re-reads the list; panels call this when an editor closes. */
  load: () => Promise<void>
}

export function useReloadableList<T>(
  fetchList: () => Promise<T[]>,
  unavailableMessage: string,
): ReloadableList<T> {
  const [items, setItems] = useState<T[]>([])
  const [loadError, setLoadError] = useState('')
  const [loaded, setLoaded] = useState(false)

  const load = useCallback(async () => {
    try {
      setItems(await fetchList())
      setLoadError('')
    } catch (error) {
      setItems([])
      setLoadError(failureMessage(error, unavailableMessage))
    } finally {
      setLoaded(true)
    }
  }, [fetchList, unavailableMessage])

  useEffect(() => {
    const first = setTimeout(() => void load(), 0)
    return () => clearTimeout(first)
  }, [load])

  return { items, loadError, loaded, load }
}
