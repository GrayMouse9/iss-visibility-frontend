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
if (env.backends.onnx.wasm) env.backends.onnx.wasm.numThreads = 1

const MODEL_ID = 'Xenova/siglip-base-patch16-224'
const progress: ProgressCallback = data => self.postMessage({ type: 'progress', data })
const modelOptions = { device: 'wasm', dtype: 'q8', progress_callback: progress } as const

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

    if (request.type === 'init') {
      const tokenizer = await AutoTokenizer.from_pretrained(MODEL_ID, { progress_callback: progress })
      const descriptions = request.data.map(point => point.description_en)
      const inputs = tokenizer(descriptions, {
        padding: 'max_length',
        truncation: true,
      })
      const textModel = await SiglipTextModel.from_pretrained(MODEL_ID, modelOptions)
      const embeddings: Record<number, number[]> = {}
      try {
        const { pooler_output } = await textModel(inputs)
        const { data, dims } = pooler_output
        const size = dims[1]
        if (!(data instanceof Float32Array) || !size || dims[0] !== descriptions.length) {
          throw new Error('Модель вернула некорректные векторы описаний.')
        }
        request.data.forEach((point, index) => {
          embeddings[point.id] = Array.from(data.subarray(index * size, (index + 1) * size))
        })
      } finally {
        await textModel.dispose()
      }
      self.postMessage({ type: 'text_embeddings_ready', data: embeddings })
      return
    }

    const processor = await AutoProcessor.from_pretrained(MODEL_ID, { progress_callback: progress })
    const image = await RawImage.read(request.data)
    const inputs = await processor(image)
    const visionModel = await SiglipVisionModel.from_pretrained(MODEL_ID, modelOptions)
    let embedding: number[]
    try {
      const { pooler_output } = await visionModel(inputs)
      if (!(pooler_output.data instanceof Float32Array)) {
        throw new Error('Модель вернула некорректный вектор фотографии.')
      }
      embedding = Array.from(pooler_output.data)
    } finally {
      await visionModel.dispose()
    }
    self.postMessage({
      type: 'image_embedding_ready',
      data: embedding,
    })
  } catch (error) {
    self.postMessage({
      type: 'error',
      data: error instanceof Error ? error.message : String(error),
    })
  }
})
