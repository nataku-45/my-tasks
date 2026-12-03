import { useLayoutEffect, useRef, useState, type FormEvent, type MouseEvent, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { formatCreated, formatDue, loadTasks, matchingTasks, STORAGE_KEY, validateFields, type FieldErrors, type Fields, type Filter, type Task } from './tasks'
import './styles.css'

type WindowState = { kind: 'create' } | { kind: 'edit' | 'delete'; task: Task }
type ButtonClick = MouseEvent<HTMLButtonElement>
const filters: { value: Filter; label: string }[] = [
  { value: 'all', label: 'Все' }, { value: 'active', label: 'В работе' }, { value: 'done', label: 'Выполненные' },
]

function NewTaskButton({ onClick, buttonRef }: { onClick: (event: ButtonClick) => void; buttonRef?: React.Ref<HTMLButtonElement> }) {
  return <button type="button" ref={buttonRef} onClick={onClick} className="button primary"><span className="plus" aria-hidden="true">+</span> Новая задача</button>
}

function Modal({ children, onCancel }: { children: ReactNode; onCancel: () => void }) {
  const ref = useRef<HTMLDialogElement>(null)
  useLayoutEffect(() => {
    const dialog = ref.current!
    dialog.showModal()
    dialog.querySelector<HTMLElement>('[data-initial-focus]')?.focus({ preventScroll: true })
    return () => dialog.close()
  }, [])
  return <dialog ref={ref} className="modal" aria-labelledby="modal-title" aria-describedby="modal-intro"
    onCancel={event => { event.preventDefault(); onCancel() }}
    onKeyDown={event => {
      if (event.key !== 'Tab') return
      const controls = event.currentTarget.querySelectorAll<HTMLElement>('input, textarea, button')
      const first = controls[0]
      const last = controls[controls.length - 1]
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus() }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus() }
    }}>
    {children}
  </dialog>
}

function TaskForm({ task, onCancel, onSave }: { task?: Task; onCancel: () => void; onSave: (value: Fields) => void }) {
  const [errors, setErrors] = useState<FieldErrors>({})
  const title = useRef<HTMLInputElement>(null)
  const description = useRef<HTMLTextAreaElement>(null)
  const due = useRef<HTMLInputElement>(null)
  function submit(event: FormEvent) {
    event.preventDefault()
    const date = due.current!
    const result = validateFields({ title: title.current!.value, description: description.current!.value, due: date.value }, !date.validity.valid)
    setErrors(result.errors)
    const first = result.errors.title ? title : result.errors.description ? description : result.errors.due ? due : null
    if (first) first.current?.focus()
    else onSave(result.value)
  }
  return <Modal onCancel={onCancel}>
    <h2 id="modal-title">{task ? 'Изменить задачу' : 'Новая задача'}</h2>
    <p className="modal-intro" id="modal-intro">Заполни поля и сохрани задачу.</p>
    <form noValidate onSubmit={submit}>
      <div className="field">
        <label htmlFor="title">Название <span aria-hidden="true">*</span></label>
        <input id="title" ref={title} required data-initial-focus defaultValue={task?.title} placeholder="Например, подготовить отчёт" aria-invalid={Boolean(errors.title)} aria-describedby={errors.title ? 'title-error' : undefined} />
        {errors.title && <span className="error-text" id="title-error" role="alert">{errors.title}</span>}
      </div>
      <div className="field">
        <label htmlFor="description">Описание</label>
        <textarea id="description" ref={description} defaultValue={task?.description} placeholder="Необязательно" aria-invalid={Boolean(errors.description)} aria-describedby={errors.description ? 'description-hint description-error' : 'description-hint'} />
        <span className="hint" id="description-hint">До 500 символов</span>
        {errors.description && <span className="error-text" id="description-error" role="alert">{errors.description}</span>}
      </div>
      <div className="field">
        <label htmlFor="due">Срок</label>
        <input type="date" id="due" ref={due} defaultValue={task?.due} aria-invalid={Boolean(errors.due)} aria-describedby={errors.due ? 'due-error' : undefined} />
        {errors.due && <span className="error-text" id="due-error" role="alert">{errors.due}</span>}
      </div>
      <div className="modal-actions"><button type="button" className="button" onClick={onCancel}>Отмена</button><button className="button primary" type="submit">Сохранить</button></div>
    </form>
  </Modal>
}

function App() {
  const [tasks, setTasks] = useState(loadTasks)
  const [filter, setFilter] = useState<Filter>('all')
  const [query, setQuery] = useState('')
  const [modal, setModal] = useState<WindowState | null>(null)
  const [storageError, setStorageError] = useState(false)
  const opener = useRef<HTMLButtonElement | null>(null)
  const topButton = useRef<HTMLButtonElement>(null)
  useLayoutEffect(() => {
    if (modal || !opener.current) return
    const target = opener.current.isConnected ? opener.current : topButton.current
    target?.focus({ preventScroll: true })
    opener.current = null
  }, [modal])

  function open(value: WindowState, event: ButtonClick) {
    opener.current = event.currentTarget
    setModal(value)
  }
  const close = () => setModal(null)
  function commit(next: Task[]) {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(next))
      setStorageError(false)
    } catch {
      setStorageError(true)
    }
    setTasks(next)
  }
  function reset() { setQuery(''); setFilter('all') }
  function save(value: Fields) {
    if (!modal || modal.kind === 'delete') return
    if (modal.kind === 'create') {
      commit([{ ...value, id: crypto.randomUUID(), createdAt: new Date().toISOString(), done: false }, ...tasks])
      reset()
    } else {
      commit(tasks.map(task => task.id === modal.task.id ? { ...task, ...value } : task))
    }
    close()
  }
  const visible = matchingTasks(tasks, query, filter)
  const create = (event: ButtonClick) => open({ kind: 'create' }, event)
  return <div className="app">
    <header className="app-header"><img className="logo" src="/mark.svg" alt="" width="22" height="22" /><span className="brand">Мои задачи</span></header>
    <main className="app-main">
      <div className="page-head">
        <div><h1>Мои задачи</h1><p className="subtitle" aria-live="polite">Всего: {tasks.length} · Выполнено: {tasks.filter(task => task.done).length}</p></div>
        <NewTaskButton onClick={create} buttonRef={topButton} />
      </div>
      {storageError && <p className="storage-error" role="alert">Не удалось сохранить изменения в браузере. Не обновляй страницу, если нужны текущие задачи.</p>}
      {tasks.length > 0 && <div className="toolbar">
        <input type="search" className="search" aria-label="Поиск" placeholder="Поиск по задачам" value={query} onChange={event => setQuery(event.target.value)} />
        <div className="tabs" role="group" aria-label="Фильтр по статусу">
          {filters.map(item => <button type="button" key={item.value} aria-pressed={filter === item.value} onClick={() => setFilter(item.value)}>{item.label}</button>)}
        </div>
      </div>}
      {visible.length > 0 ? <div className="task-list">
        {visible.map(task => <article className="task" key={task.id}>
          <div className="task-top">
            <div className="task-copy"><h3>{task.title}</h3>{task.description && <p>{task.description}</p>}</div>
            <span className={`status${task.done ? ' done' : ''}`}>{task.done ? 'Выполнена' : 'В работе'}</span>
          </div>
          <div className="task-meta">{task.due && <>Срок: <time dateTime={task.due}>{formatDue(task.due)}</time> · </>}Создана: <time dateTime={task.createdAt}>{formatCreated(task.createdAt)}</time></div>
          <div className="task-actions">
            <button type="button" onClick={() => commit(tasks.map(item => item.id === task.id ? { ...item, done: !item.done } : item))}>{task.done ? 'Вернуть в работу' : 'Завершить'}</button>
            <button type="button" onClick={event => open({ kind: 'edit', task }, event)}>Изменить</button>
            <button type="button" onClick={event => open({ kind: 'delete', task }, event)}>Удалить</button>
          </div>
        </article>)}
      </div> : tasks.length === 0 ? <section className="state">
        <div className="state-icon" aria-hidden="true">☑</div><h2>Задач пока нет</h2><p>Создай первую задачу, чтобы ничего не забыть.</p><NewTaskButton onClick={create} />
      </section> : <section className="state">
        <div className="state-icon" aria-hidden="true">⌕</div><h2>Ничего не найдено</h2><p>Попробуй другой запрос или сбрось фильтры.</p><button type="button" className="button" onClick={reset}>Сбросить фильтры</button>
      </section>}
    </main>
    {modal && (modal.kind === 'delete' ? <Modal onCancel={close}>
      <h2 id="modal-title">Удалить задачу?</h2><p className="modal-intro" id="modal-intro">Задача будет удалена без возможности восстановления.</p>
      <div className="delete-name">{modal.task.title}</div>
      <div className="modal-actions">
        <button type="button" className="button" data-initial-focus onClick={close}>Отмена</button>
        <button type="button" className="button danger" onClick={() => { commit(tasks.filter(task => task.id !== modal.task.id)); close() }}>Удалить</button>
      </div>
    </Modal> : <TaskForm task={modal.kind === 'edit' ? modal.task : undefined} onCancel={close} onSave={save} />)}
  </div>
}

createRoot(document.getElementById('root')!).render(<App />)
