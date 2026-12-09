import { createSlice } from '@reduxjs/toolkit'
import type { PayloadAction } from '@reduxjs/toolkit'

interface CachedEmbedding {
  description: string
  vector: number[]
}

interface ImageSearchState {
  textEmbeddings: Record<number, CachedEmbedding>
}

const initialState: ImageSearchState = {
  textEmbeddings: {},
}

const imageSearchSlice = createSlice({
  name: 'imageSearch',
  initialState,
  reducers: {
    cacheTextEmbeddings(
      state,
      action: PayloadAction<Record<number, CachedEmbedding>>,
    ) {
      Object.assign(state.textEmbeddings, action.payload)
    },
  },
})

export const { cacheTextEmbeddings } = imageSearchSlice.actions
export default imageSearchSlice.reducer
