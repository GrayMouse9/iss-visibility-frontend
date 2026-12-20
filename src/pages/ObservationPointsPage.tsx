import { useEffect } from 'react'
import { ObservationPointCard } from '../components/ObservationPointCard'
import { ObservationPointLatitudeFilter } from '../components/ObservationPointLatitudeFilter'
import { RequestError } from '../components/RequestError'
import { useObservationPointImageSearch } from '../hooks/useObservationPointImageSearch'
import { useAppDispatch, useAppSelector } from '../store/store'
import { applyLatitudeFilter, catalogPageSize, deleteObservationPoint, loadObservationPoints, setCatalogPage } from '../store/observationPointsSlice'

const pageNumberFormat = new Intl.NumberFormat('ru-RU')

export function ObservationPointsPage() {
  const dispatch = useAppDispatch()
  const { minLatitude, catalog } = useAppSelector(state => state.observationPoints)
  const { token, isAuthenticated } = useAppSelector(state => state.auth)
  const { page, total } = catalog
  const totalPages = Math.ceil(total / catalogPageSize)
  const imageSearch = useObservationPointImageSearch()
  const showResults = imageSearch.results !== null
  const points = imageSearch.results ?? catalog.items

  useEffect(() => {
    const request = dispatch(loadObservationPoints())
    return () => { request.abort() }
  }, [dispatch, minLatitude, page, token])

  function changePage(nextPage: number) {
    imageSearch.reset()
    dispatch(setCatalogPage(nextPage))
  }

  async function remove(id: number, name: string) {
    if (!window.confirm(`Удалить точку «${name}»?`)) return
    const result = await dispatch(deleteObservationPoint(id))
    if (deleteObservationPoint.fulfilled.match(result)) {
      imageSearch.reset()
      dispatch(loadObservationPoints())
    }
  }

  return <section aria-labelledby="observation-points-heading">
    <h1 id="observation-points-heading" className="title">Точки наблюдения</h1>
    <ObservationPointLatitudeFilter onApply={(value) => {
      imageSearch.reset()
      if (value === minLatitude && page === 1) dispatch(loadObservationPoints())
      else dispatch(applyLatitudeFilter())
    }} />
    <div className="image-search">
      <label className="field__label" htmlFor="observation-search-image">Поиск по фото на текущей странице</label>
      <input id="observation-search-image" type="file" accept="image/*"
        disabled={imageSearch.loading || catalog.loading || catalog.items.length === 0 || !!catalog.error}
        onChange={event => {
          const file = event.currentTarget.files?.[0]
          event.currentTarget.value = ''
          if (file) void imageSearch.search(file, catalog.items)
        }} />
      {showResults && <button className="text-button" type="button" onClick={imageSearch.reset}>Сбросить поиск</button>}
      {imageSearch.loading && <p role="status">Ищем похожие точки…</p>}
      <RequestError message={imageSearch.error} />
    </div>
    <RequestError message={catalog.error} onRetry={() => dispatch(loadObservationPoints())} />
    <div className="grid">
      {points.map(point => <ObservationPointCard key={point.id} observationPoint={point}
        onDelete={isAuthenticated && point.is_mine === 1 ? () => { void remove(point.id, point.name) } : undefined} />)}
      {showResults && points.length === 0 && <p className="empty" role="status">Похожие точки не найдены</p>}
      {!showResults && !catalog.loading && !catalog.error && points.length === 0 && <p className="empty" role="status">Ничего не найдено</p>}
    </div>
    {!catalog.error && totalPages > 1 && <nav className="catalog-pagination" aria-label="Страницы каталога">
      <button className="catalog-pagination__button" type="button" disabled={page === 1} onClick={() => changePage(page - 1)}>Назад</button>
      <span className="catalog-pagination__status" aria-live="polite">
        Страница <strong>{pageNumberFormat.format(page)}</strong> из <strong>{pageNumberFormat.format(totalPages)}</strong>
      </span>
      <button className="catalog-pagination__button" type="button" disabled={page >= totalPages} onClick={() => changePage(page + 1)}>Далее</button>
    </nav>}
  </section>
}
