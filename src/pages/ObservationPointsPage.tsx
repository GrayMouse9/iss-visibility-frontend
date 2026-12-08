import { useEffect } from 'react'
import { ObservationPointCard } from '../components/ObservationPointCard'
import { ObservationPointLatitudeFilter } from '../components/ObservationPointLatitudeFilter'
import { RequestError } from '../components/RequestError'
import { useAppDispatch, useAppSelector } from '../store/store'
import { applyLatitudeFilter, catalogPageSize, deleteObservationPoint, loadObservationPoints, setCatalogPage } from '../store/observationPointsSlice'

const pageNumberFormat = new Intl.NumberFormat('ru-RU')

export function ObservationPointsPage() {
  const dispatch = useAppDispatch()
  const { minLatitude, catalog } = useAppSelector(state => state.observationPoints)
  const { token, isAuthenticated } = useAppSelector(state => state.auth)
  const { page, total } = catalog
  const totalPages = Math.ceil(total / catalogPageSize)

  useEffect(() => {
    const request = dispatch(loadObservationPoints())
    return () => { request.abort() }
  }, [dispatch, minLatitude, page, token])

  async function remove(id: number, name: string) {
    if (!window.confirm(`Удалить точку «${name}»?`)) return
    const result = await dispatch(deleteObservationPoint(id))
    if (deleteObservationPoint.fulfilled.match(result)) dispatch(loadObservationPoints())
  }

  return <section aria-labelledby="observation-points-heading">
    <h1 id="observation-points-heading" className="title">Точки наблюдения</h1>
    <ObservationPointLatitudeFilter onApply={(value) => {
      if (value === minLatitude && page === 1) dispatch(loadObservationPoints())
      else dispatch(applyLatitudeFilter())
    }} />
    <RequestError message={catalog.error} onRetry={() => dispatch(loadObservationPoints())} />
    <div className="grid">
      {catalog.items.map(point => <ObservationPointCard key={point.id} observationPoint={point}
        onDelete={isAuthenticated && point.is_mine === 1 ? () => { void remove(point.id, point.name) } : undefined} />)}
      {!catalog.loading && !catalog.error && catalog.items.length === 0 && <p className="empty" role="status">Ничего не найдено</p>}
    </div>
    {!catalog.error && totalPages > 1 && <nav className="catalog-pagination" aria-label="Страницы каталога">
      <button className="catalog-pagination__button" type="button" disabled={page === 1} onClick={() => dispatch(setCatalogPage(page - 1))}>Назад</button>
      <span className="catalog-pagination__status" aria-live="polite">
        Страница <strong>{pageNumberFormat.format(page)}</strong> из <strong>{pageNumberFormat.format(totalPages)}</strong>
      </span>
      <button className="catalog-pagination__button" type="button" disabled={page >= totalPages} onClick={() => dispatch(setCatalogPage(page + 1))}>Далее</button>
    </nav>}
  </section>
}
