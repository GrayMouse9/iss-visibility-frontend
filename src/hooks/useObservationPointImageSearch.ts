import { useEffect, useRef, useState } from 'react'
import { authorizationHeaders, observationPointsApi } from '../api/client'
import { cosineSimilarity } from '../search/cosineSimilarity'
import { cacheTextEmbeddings } from '../store/imageSearchSlice'
import { pointFromResponse } from '../store/observationPointsSlice'
import { useAppDispatch, useAppSelector } from '../store/store'
import type { ObservationPoint } from '../types/observationPoint'
import type { SearchMessage, SearchResponse, SearchResults } from '../workers/search.worker'

const pageSize = 100
const similarityThreshold = 0.07
const topK = 2

type SearchCandidate = ObservationPoint & { description_en: string }

async function loadCandidates(minLatitude: number, token: string | null, signal: AbortSignal) {
  const candidates = new Map<number, SearchCandidate>()

  for (let offset = 0; ; offset += pageSize) {
    const { data } = await observationPointsApi.observationPoints.observationPointsList(
      { min_latitude: minLatitude, limit: pageSize, offset },
      { headers: authorizationHeaders(token), signal },
    )

    for (const point of data) {
      const description = point.description_en?.trim()
      if (description) {
        const candidate = pointFromResponse(point)
        candidates.set(candidate.id, { ...candidate, description_en: description })
      }
    }

    if (data.length < pageSize) return [...candidates.values()]
  }
}

function requestWorker<Type extends keyof SearchResults>(
  worker: Worker,
  request: SearchMessage,
  expected: Type,
  signal: AbortSignal,
) {
  signal.throwIfAborted()

  return new Promise<SearchResults[Type]>((resolve, reject) => {
    function cleanup() {
      worker.removeEventListener('message', onMessage)
      worker.removeEventListener('error', onWorkerError)
      signal.removeEventListener('abort', onAbort)
    }

    function onMessage({ data }: MessageEvent<SearchResponse>) {
      if (data.type === expected) {
        cleanup()
        resolve(data.data as SearchResults[Type])
      } else if (data.type === 'error') {
        cleanup()
        reject(new Error(data.data))
      }
    }

    function onWorkerError(event: ErrorEvent) {
      cleanup()
      reject(new Error(event.message || 'Не удалось запустить модель поиска.'))
    }

    function onAbort() {
      cleanup()
      reject(signal.reason)
    }

    worker.addEventListener('message', onMessage)
    worker.addEventListener('error', onWorkerError)
    signal.addEventListener('abort', onAbort, { once: true })
    try {
      worker.postMessage(request)
    } catch (error) {
      cleanup()
      reject(error)
    }
  })
}

export function useObservationPointImageSearch(minLatitude: number, token: string | null) {
  const dispatch = useAppDispatch()
  const cache = useAppSelector(state => state.imageSearch.textEmbeddings)
  const worker = useRef<Worker | null>(null)
  const active = useRef<AbortController | null>(null)
  const [results, setResults] = useState<ObservationPoint[] | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => () => {
    active.current?.abort()
    worker.current?.terminate()
    worker.current = null
  }, [])

  function reset() {
    if (active.current) {
      active.current.abort()
      active.current = null
      worker.current?.terminate()
      worker.current = null
    }
    setResults(null)
    setLoading(false)
    setError('')
  }

  async function search(file: File) {
    if (active.current) return

    const controller = new AbortController()
    const { signal } = controller
    active.current = controller
    setResults(null)
    setLoading(true)
    setError('')

    try {
      const candidates = await loadCandidates(minLatitude, token, signal)
      signal.throwIfAborted()
      if (candidates.length === 0) {
        setResults([])
        return
      }

      const modelWorker = worker.current ??= new Worker(
        new URL('../workers/search.worker.ts', import.meta.url),
        { type: 'module' },
      )
      const missing = candidates.filter(point => cache[point.id]?.description !== point.description_en)
      let embeddings = cache

      if (missing.length) {
        const descriptions = missing.map(({ id, description_en }) => ({ id, description_en }))
        const vectors = await requestWorker(
          modelWorker, { type: 'init', data: descriptions }, 'text_embeddings_ready', signal,
        )
        const updates = Object.fromEntries(descriptions.map(({ id, description_en }) => [
          id, { description: description_en, vector: vectors[id] },
        ]))
        signal.throwIfAborted()
        dispatch(cacheTextEmbeddings(updates))
        embeddings = { ...cache, ...updates }
      }

      const imageVector = await requestWorker(
        modelWorker, { type: 'image', data: file }, 'image_embedding_ready', signal,
      )
      signal.throwIfAborted()
      setResults(candidates
        .map(point => ({ point, score: cosineSimilarity(imageVector, embeddings[point.id].vector) }))
        .filter(({ score }) => score >= similarityThreshold)
        .sort((a, b) => b.score - a.score)
        .slice(0, topK)
        .map(({ point }) => point))
    } catch (failure) {
      if (!signal.aborted) {
        worker.current?.terminate()
        worker.current = null
        const message = failure instanceof Error ? failure.message : String(failure)
        setError(`Поиск по фото недоступен. ${message}`)
      }
    } finally {
      if (active.current === controller) {
        active.current = null
        setLoading(false)
      }
    }
  }

  return { results, loading, error, search, reset }
}
