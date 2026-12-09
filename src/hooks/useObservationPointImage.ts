import { isTauri } from '@tauri-apps/api/core'
import { fetch as tauriFetch } from '@tauri-apps/plugin-http'
import { useEffect, useState } from 'react'
import { observationPointMediaUrl } from '../utils/observationPointMedia'

export function useObservationPointImage(value: string) {
  const source = observationPointMediaUrl(value)
  const useNativeRequest = isTauri() && source.startsWith('/s3/iss-visibility/')
  const [image, setImage] = useState<{ source: string; url: string }>()

  useEffect(() => {
    if (!useNativeRequest) return

    const controller = new AbortController()
    let objectUrl = ''
    const url = `http://10.233.124.195:9200${source.slice('/s3'.length)}`

    async function loadImage() {
      const response = await tauriFetch(url, { signal: controller.signal })
      if (!response.ok) return

      const blob = await response.blob()
      if (controller.signal.aborted) return

      objectUrl = URL.createObjectURL(blob)
      setImage({ source, url: objectUrl })
    }

    void loadImage().catch(() => {
      // При ошибке карточка покажет стандартное фото.
    })

    return () => {
      controller.abort()
      if (objectUrl) URL.revokeObjectURL(objectUrl)
    }
  }, [source, useNativeRequest])

  if (!useNativeRequest) return source
  return image?.source === source ? image.url : ''
}
