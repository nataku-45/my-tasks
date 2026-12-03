export const STORAGE_KEY = 'my-tasks:v1'

export type Fields = { title: string; description: string; due: string }
export type Task = Fields & { id: string; done: boolean; createdAt: string }
export type Filter = 'all' | 'active' | 'done'
export type FieldErrors = Partial<Record<keyof Fields, string>>

export function loadTasks(): Task[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (raw === null) return []
    const data: unknown = JSON.parse(raw)
    return Array.isArray(data) ? data : []
  } catch {
    return []
  }
}

export function matchingTasks(tasks: Task[], query: string, filter: Filter) {
  const needle = query.trim().toLowerCase()
  return tasks.filter(task =>
    (filter === 'all' || task.done === (filter === 'done')) &&
    (task.title.toLowerCase().includes(needle) || task.description.toLowerCase().includes(needle)),
  )
}

export function validateFields(fields: Fields, badDate: boolean) {
  const value = { ...fields, title: fields.title.trim(), description: fields.description.trim() }
  const errors: FieldErrors = {}
  if (!value.title) errors.title = 'Введите название задачи'
  else if (value.title.length > 100) errors.title = 'Название должно быть не длиннее 100 символов'
  if (value.description.length > 500) errors.description = 'Описание должно быть не длиннее 500 символов'
  if (badDate) errors.due = 'Укажите корректную дату или очистите поле'
  return { value, errors }
}

const localDate = new Intl.DateTimeFormat('ru-RU', { day: '2-digit', month: '2-digit', year: 'numeric' })
export const formatCreated = (date: string) => localDate.format(new Date(date))
export const formatDue = (date: string) => date.split('-').reverse().join('.')
