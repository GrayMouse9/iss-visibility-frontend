import { createAsyncThunk, createSlice, isAnyOf } from '@reduxjs/toolkit'
import type { PayloadAction } from '@reduxjs/toolkit'
import axios from 'axios'
import { observationPointsApi, authorizationHeaders, apiUnavailable, requestError } from '../api/client'
import type { DtoObservationPointFeed, DtoObservationPointList, HandlerPublishRequest } from '../api/generated/ObservationPointsApi'
import { isPagesDemo } from '../config/deployment'
import { observationPointsMock } from '../mocks/observationPoints'
import type { ObservationPoint } from '../types/observationPoint'
import { loggedIn, loggedOut } from './authSlice'
import type { RootState } from './store'

type Source = 'api' | 'mock'
interface RequestState { loading: boolean; error: string | null; requestId: string | null }
export const catalogPageSize = 10

export interface ObservationPointsState {
  minLatitude: number
  latitudeInput: number
  catalog: RequestState & { items: ObservationPoint[]; source: Source; page: number; total: number }
  feed: RequestState & { point: ObservationPoint | null; source: Source }
  draft: RequestState & { point: ObservationPoint | null; loaded: boolean }
  mutation: RequestState
}
const requestState: RequestState = { loading: false, error: null, requestId: null }
const initialState: ObservationPointsState = {
  minLatitude: -90, latitudeInput: -90,
  catalog: { ...requestState, items: [], source: 'api', page: 1, total: 0 },
  feed: { ...requestState, point: null, source: 'api' },
  draft: { ...requestState, point: null, loaded: false },
  mutation: { ...requestState },
}
type ThunkConfig = { state: RootState; rejectValue: string }
const createPointsThunk = createAsyncThunk.withTypes<ThunkConfig>()

export function pointFromResponse(point: DtoObservationPointFeed & DtoObservationPointList): ObservationPoint {
  if (!Number.isSafeInteger(point.id) || !point.name) throw new Error('Некорректный ответ API')
  return {
    id: point.id!, name: point.name, description: point.description ?? '',
    description_en: point.description_en ?? '',
    image_url: point.image_url ?? '', video_url: point.video_url ?? '',
    latitude: point.latitude ?? null, longitude: point.longitude ?? null,
    likes: point.likes ?? 0, is_mine: point.is_mine ?? 0, liked: point.liked ?? 0,
  }
}

export const loadObservationPoints = createPointsThunk(
  'observationPoints/loadCatalog',
  async (_, { getState, rejectWithValue, signal }) => {
    const { auth, observationPoints: { minLatitude, catalog } } = getState()
    const offset = (catalog.page - 1) * catalogPageSize
    if (!isPagesDemo) {
      try {
        const response = await observationPointsApi.observationPoints.observationPointsList(
          { min_latitude: minLatitude, limit: catalogPageSize, offset },
          { headers: authorizationHeaders(auth.token), signal },
        )
        const totalHeader = response.headers['x-total-count']
        const total = Number(totalHeader)
        if (typeof totalHeader !== 'string' || !/^\d+$/.test(totalHeader) || !Number.isSafeInteger(total)) {
          return rejectWithValue('Ответ каталога не содержит корректного числа точек.')
        }
        return { items: response.data.map(pointFromResponse), source: 'api' as Source, total }
      } catch (error) {
        if (auth.isAuthenticated || !apiUnavailable(error)) return rejectWithValue(requestError(error))
      }
    }
    const items = observationPointsMock.filter(point => point.latitude !== null && point.latitude >= minLatitude)
    return { items: items.slice(offset, offset + catalogPageSize), source: 'mock' as Source, total: items.length }
  },
)

export const loadObservationPointFeed = createPointsThunk(
  'observationPoints/loadFeed',
  async ({ id, after }: { id?: string; after?: string }, { getState, rejectWithValue, signal }) => {
    if ([id, after].some(value => value !== undefined && (!/^[1-9]\d*$/.test(value) || !Number.isSafeInteger(Number(value))))) {
      return rejectWithValue('Точка наблюдения не найдена')
    }
    if (!isPagesDemo) {
      const { auth } = getState()
      const params = { headers: authorizationHeaders(auth.token), signal }
      try {
        const response = await observationPointsApi.observationPoints.feedList(
          { id: id === undefined ? undefined : Number(id), after: after === undefined ? undefined : Number(after) },
          params,
        )
        return { point: pointFromResponse(response.data), source: 'api' as Source }
      } catch (error) {
        if (axios.isAxiosError(error) && error.response?.status === 404) {
          return rejectWithValue('Точка наблюдения не найдена')
        }
        if (auth.isAuthenticated || !apiUnavailable(error)) return rejectWithValue(requestError(error))
      }
    }
    const index = observationPointsMock.findIndex(point => String(point.id) === (id ?? after))
    if (id !== undefined && index < 0) return rejectWithValue('Точка наблюдения не найдена')
    const position = id === undefined ? (index + 1) % observationPointsMock.length : index
    return { point: observationPointsMock[position], source: 'mock' as Source }
  },
)

export const loadObservationPointDraft = createPointsThunk(
  'observationPoints/loadDraft',
  async (_, { getState, rejectWithValue, signal }) => {
    try {
      const response = await observationPointsApi.observationPoints.draftList({ headers: authorizationHeaders(getState().auth.token), signal })
      return pointFromResponse(response.data)
    } catch (error) {
      if (axios.isAxiosError(error) && error.response?.status === 404) return null
      return rejectWithValue(requestError(error))
    }
  },
)

export const createObservationPointDraft = createPointsThunk(
  'observationPoints/createDraft',
  async (data: { name: string; image?: File; video?: File }, { getState, rejectWithValue, dispatch }) => {
    try {
      const response = await observationPointsApi.observationPoints.observationPointsCreate(data, { headers: authorizationHeaders(getState().auth.token) })
      return pointFromResponse(response.data)
    } catch (error) {
      // A partial upload failure may still leave a draft on the server.
      await dispatch(loadObservationPointDraft())
      return rejectWithValue(requestError(error))
    }
  },
)

export const publishObservationPoint = createPointsThunk(
  'observationPoints/publish',
  async (data: { id: number; fields: HandlerPublishRequest }, { getState, rejectWithValue }) => {
    try {
      const response = await observationPointsApi.observationPoints.publishUpdate(data.id, data.fields, { headers: authorizationHeaders(getState().auth.token) })
      return pointFromResponse(response.data)
    } catch (error) { return rejectWithValue(requestError(error)) }
  },
)

export const deleteObservationPoint = createPointsThunk(
  'observationPoints/delete',
  async (id: number, { getState, rejectWithValue }) => {
    try {
      await observationPointsApi.observationPoints.observationPointsDelete(id, { headers: authorizationHeaders(getState().auth.token) })
      return id
    } catch (error) { return rejectWithValue(requestError(error)) }
  },
)

export const setObservationPointLike = createPointsThunk(
  'observationPoints/setLike',
  async (data: { id: number; value: number }, { getState, rejectWithValue }) => {
    try {
      const response = await observationPointsApi.observationPoints.likeCreate(data.id, { value: data.value }, { headers: authorizationHeaders(getState().auth.token) })
      return { ...pointFromResponse(response.data), liked: data.value }
    } catch (error) { return rejectWithValue(requestError(error)) }
  },
)

const observationPointsSlice = createSlice({
  name: 'observationPoints', initialState,
  reducers: {
    setLatitudeInput(state, action: PayloadAction<number>) { state.latitudeInput = action.payload },
    applyLatitudeFilter(state) {
      state.minLatitude = state.latitudeInput
      state.catalog.page = 1
    },
    setCatalogPage(state, action: PayloadAction<number>) { state.catalog.page = action.payload },
    clearMutationError(state) { state.mutation.error = null },
  },
  extraReducers: builder => {
    builder.addCase(loggedIn, state => ({ ...initialState, minLatitude: state.minLatitude, latitudeInput: state.latitudeInput })).addCase(loggedOut, () => initialState)
    builder.addCase(loadObservationPoints.pending, (state, action) => {
      state.catalog = { ...state.catalog, loading: true, error: null, requestId: action.meta.requestId }
    }).addCase(loadObservationPoints.fulfilled, (state, action) => {
      if (state.catalog.requestId !== action.meta.requestId) return
      Object.assign(state.catalog, action.payload, { loading: false })
      const lastPage = Math.max(1, Math.ceil(state.catalog.total / catalogPageSize))
      state.catalog.page = Math.min(state.catalog.page, lastPage)
    }).addCase(loadObservationPoints.rejected, (state, action) => {
      if (state.catalog.requestId !== action.meta.requestId) return
      Object.assign(state.catalog, { loading: false, items: [], error: action.meta.aborted ? null : action.payload ?? 'Ошибка загрузки каталога' })
    })
    builder.addCase(loadObservationPointFeed.pending, (state, action) => {
      state.feed = { ...state.feed, loading: true, error: null, point: null, requestId: action.meta.requestId }
    }).addCase(loadObservationPointFeed.fulfilled, (state, action) => {
      if (state.feed.requestId !== action.meta.requestId) return
      Object.assign(state.feed, action.payload, { loading: false })
    }).addCase(loadObservationPointFeed.rejected, (state, action) => {
      if (state.feed.requestId !== action.meta.requestId) return
      Object.assign(state.feed, { loading: false, error: action.meta.aborted ? null : action.payload ?? 'Ошибка загрузки ленты' })
    })
    builder.addCase(loadObservationPointDraft.pending, (state, action) => {
      Object.assign(state.draft, { loading: true, loaded: false, error: null, requestId: action.meta.requestId })
    }).addCase(loadObservationPointDraft.fulfilled, (state, action) => {
      if (state.draft.requestId !== action.meta.requestId) return
      Object.assign(state.draft, { point: action.payload, loading: false, loaded: true })
    }).addCase(loadObservationPointDraft.rejected, (state, action) => {
      if (state.draft.requestId !== action.meta.requestId) return
      Object.assign(state.draft, { loading: false, error: action.meta.aborted ? null : action.payload ?? 'Ошибка загрузки черновика' })
    })
    builder.addCase(createObservationPointDraft.fulfilled, (state, action) => {
      if (state.mutation.requestId === action.meta.requestId) state.draft.point = action.payload
    }).addCase(publishObservationPoint.fulfilled, (state, action) => {
      if (state.mutation.requestId === action.meta.requestId) state.draft.point = null
    }).addCase(deleteObservationPoint.fulfilled, (state, action) => {
      if (state.mutation.requestId !== action.meta.requestId) return
      state.catalog.items = state.catalog.items.filter(point => point.id !== action.payload)
      if (state.draft.point?.id === action.payload) state.draft.point = null
    }).addCase(setObservationPointLike.fulfilled, (state, action) => {
      if (state.mutation.requestId !== action.meta.requestId) return
      if (state.feed.point?.id === action.payload.id) Object.assign(state.feed.point, { likes: action.payload.likes, liked: action.payload.liked })
    })
    // Matchers run after the specific fulfilled handlers above.
    builder.addMatcher(isAnyOf(createObservationPointDraft.pending, publishObservationPoint.pending, deleteObservationPoint.pending, setObservationPointLike.pending), (state, action) => {
      state.mutation = { loading: true, error: null, requestId: action.meta.requestId }
    }).addMatcher(isAnyOf(createObservationPointDraft.fulfilled, createObservationPointDraft.rejected, publishObservationPoint.fulfilled, publishObservationPoint.rejected, deleteObservationPoint.fulfilled, deleteObservationPoint.rejected, setObservationPointLike.fulfilled, setObservationPointLike.rejected), (state, action) => {
      if (state.mutation.requestId !== action.meta.requestId) return
      state.mutation.loading = false
      state.mutation.error = action.meta.requestStatus === 'rejected' ? (typeof action.payload === 'string' ? action.payload : 'Ошибка выполнения операции') : null
    })
  },
})
export const { setLatitudeInput, applyLatitudeFilter, setCatalogPage, clearMutationError } = observationPointsSlice.actions
export default observationPointsSlice.reducer
