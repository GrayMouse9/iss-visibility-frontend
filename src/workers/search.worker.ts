import {
  AutoProcessor,
  AutoTokenizer,
  env,
  RawImage,
  SiglipTextModel,
  SiglipVisionModel,
} from '@huggingface/transformers'
import type { ProgressCallback } from '@huggingface/transformers'

env.allowLocalModels = false
env.allowRemoteModels = true

const MODEL_ID = 'Xenova/siglip-base-patch16-224'

async function loadSiglip(progressCallback?: ProgressCallback) {
  const options = {
    device: 'wasm',
    dtype: 'q8',
    progress_callback: progressCallback,
  } as const

  const tokenizer = await AutoTokenizer.from_pretrained(MODEL_ID, {
    progress_callback: progressCallback,
  })
  const processor = await AutoProcessor.from_pretrained(MODEL_ID, {
    progress_callback: progressCallback,
  })
  const textModel = await SiglipTextModel.from_pretrained(MODEL_ID, options)
  const visionModel = await SiglipVisionModel.from_pretrained(MODEL_ID, options)

  return { tokenizer, processor, textModel, visionModel }
}

let models: ReturnType<typeof loadSiglip> | undefined

export function getSiglip(progressCallback?: ProgressCallback) {
  models ??= loadSiglip(progressCallback).catch((error: unknown) => {
    models = undefined
    throw error
  })
  return models
}

export type SearchMessage =
  | { type: 'init'; data: { id: number; description_en: string }[] }
  | { type: 'image'; data: File }

export interface SearchResults {
  text_embeddings_ready: Record<number, number[]>
  image_embedding_ready: number[]
}

export type SearchResponse =
  | { [Type in keyof SearchResults]: { type: Type; data: SearchResults[Type] } }[keyof SearchResults]
  | { type: 'progress'; data: Parameters<ProgressCallback>[0] }
  | { type: 'error'; data: string }

self.addEventListener('message', async (event: MessageEvent<SearchMessage>) => {
  const request = event.data

  try {
    if (request.type === 'init' && request.data.length === 0) {
      self.postMessage({ type: 'text_embeddings_ready', data: {} })
      return
    }

    const { tokenizer, processor, textModel, visionModel } = await getSiglip(
      data => self.postMessage({ type: 'progress', data }),
    )

    if (request.type === 'init') {
      const descriptions = request.data.map(point => point.description_en)
      const inputs = tokenizer(descriptions, {
        padding: 'max_length',
        truncation: true,
      })
      const { pooler_output } = await textModel(inputs)
      const { data, dims } = pooler_output
      const size = dims[1]

      if (!(data instanceof Float32Array) || !size || dims[0] !== descriptions.length) {
        throw new Error('Модель вернула некорректные векторы описаний.')
      }

      const embeddings: Record<number, number[]> = {}
      request.data.forEach((point, index) => {
        embeddings[point.id] = Array.from(
          data.subarray(index * size, (index + 1) * size),
        )
      })

      self.postMessage({ type: 'text_embeddings_ready', data: embeddings })
      return
    }

    const image = await RawImage.read(request.data)
    const inputs = await processor(image)
    const { pooler_output } = await visionModel(inputs)

    if (!(pooler_output.data instanceof Float32Array)) {
      throw new Error('Модель вернула некорректный вектор фотографии.')
    }

    self.postMessage({
      type: 'image_embedding_ready',
      data: Array.from(pooler_output.data),
    })
  } catch (error) {
    self.postMessage({
      type: 'error',
      data: error instanceof Error ? error.message : String(error),
    })
  }
})
