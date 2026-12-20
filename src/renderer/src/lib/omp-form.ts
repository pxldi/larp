import type { OmpFormData } from '../../../../shared/omp.mts'

const safeTags = new Set('a b blockquote br caption code dd div dl dt em fieldset h1 h2 h3 h4 h5 h6 hr i input label legend li ol optgroup option p pre select small span strong table tbody td textarea th thead tr ul'.split(' '))
const safeAttrs = new Set('checked colspan disabled for id label max maxlength min minlength multiple name pattern placeholder readonly required rows selected size step title type value'.split(' '))
const inputTypes = new Set('checkbox email hidden number password radio range tel text url'.split(' '))

type Control = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement

function controlsByName(root: HTMLElement): Map<string, Control[]> {
  const groups = new Map<string, Control[]>()
  for (const field of root.querySelectorAll<Control>('input[name], select[name], textarea[name]')) {
    if (!field.name || field.matches(':disabled')) continue
    const group = groups.get(field.name) ?? []
    group.push(field)
    groups.set(field.name, group)
  }
  return groups
}

export function mountOmpForm(root: HTMLElement, html: string): void {
  // Parse in an inert template and create only the elements and attributes this form can use.
  const template = document.createElement('template')
  template.innerHTML = html
  const source = template.content.querySelector('form') ?? template.content
  const idPrefix = crypto.randomUUID() + '-'
  function copy(parent: HTMLElement, node: Node): void {
    if (node.nodeType === Node.TEXT_NODE) {
      parent.append(document.createTextNode(node.textContent ?? ''))
      return
    }
    if (!(node instanceof HTMLElement) || !safeTags.has(node.localName)) return
    const element = document.createElement(node.localName)
    for (const { name, value } of node.attributes) {
      if (!safeAttrs.has(name)) continue
      element.setAttribute(name, name === 'id' || name === 'for' ? idPrefix + value : value)
    }
    if (element instanceof HTMLInputElement && !inputTypes.has(element.type)) return
    parent.append(element)
    for (const child of node.childNodes) copy(element, child)
  }
  root.replaceChildren()
  for (const child of source.childNodes) copy(root, child)

  const others = new Map<string, HTMLInputElement>()
  const groups = controlsByName(root)
  for (const [name, fields] of groups) {
    const choices = fields.filter((field) => field.type === 'radio' || field.type === 'checkbox') as HTMLInputElement[]
    if (choices.length < 2) continue
    for (const choice of choices) {
      if (choice.required) choice.dataset.ompRequired = ''
      choice.required = false
    }
    if (choices.some((choice) => [...(choice.labels ?? [])].some((label) => /^other\b/i.test(label.textContent?.trim() ?? '')))) continue
    const label = document.createElement('label')
    label.className = 'block'
    label.append('Other ')
    const input = document.createElement('input')
    input.type = 'text'
    input.dataset.ompOther = name
    input.autocomplete = 'off'
    input.className = 'px-2 py-1'
    label.append(input)
    const last = choices[choices.length - 1]
    ;(last.closest('label') ?? last).after(label)
    others.set(name, input)
    input.addEventListener('input', () => {
      if (input.value.trim()) for (const choice of choices) if (choice.type === 'radio') choice.checked = false
    })
    for (const choice of choices) {
      choice.addEventListener('change', () => {
        if (choice.type === 'radio' && choice.checked) input.value = ''
      })
    }
  }
  root.oninput = () => {
    for (const fields of groups.values()) for (const field of fields) field.setCustomValidity('')
    for (const input of others.values()) input.setCustomValidity('')
  }
  root.querySelector('input:not([type=hidden]):not(:disabled), select:not(:disabled), textarea:not(:disabled)')?.setAttribute('data-omp-focus', '')
}

export function readOmpForm(root: HTMLElement, form: HTMLFormElement): OmpFormData | null {
  const data = new FormData(form)
  const result = new Map<string, OmpFormData[string]>()
  const others = new Map([...root.querySelectorAll<HTMLInputElement>('[data-omp-other]')].map((input) => [input.dataset.ompOther, input.value.trim()]))
  for (const [name, fields] of controlsByName(root)) {
    const active = fields.filter((field) => field.type !== 'hidden')
    const choices = active.filter((field) => field.type === 'radio' || field.type === 'checkbox') as HTMLInputElement[]
    const multiSelect = active.find((field): field is HTMLSelectElement => field instanceof HTMLSelectElement && field.multiple)
    const many = choices.filter((field) => field.type === 'checkbox').length > 1 || (multiSelect?.options.length ?? 0) > 1
    const other = others.get(name)
    if (choices.length) {
      const selected = choices.filter((choice) => choice.checked).map((choice) => choice.value)
      if (other) selected.push(other)
      if (!selected.length && choices.some((choice) => 'ompRequired' in choice.dataset)) {
        choices[0].setCustomValidity('Choose an option or enter another answer.')
        choices[0].reportValidity()
        return null
      }
      if (many) result.set(name, [...new Set(selected)])
      else if (selected.length) result.set(name, selected[0])
      else if (fields.some((field) => field.type === 'hidden')) result.set(name, String(data.get(name) ?? ''))
      continue
    }
    const field = active[0] ?? fields[0]
    if (field.required && !field.value.trim()) {
      field.setCustomValidity('Enter an answer.')
      field.reportValidity()
      return null
    }
    if (multiSelect) {
      const selected = [...new Set([...multiSelect.selectedOptions].filter((option) => !option.matches(':disabled')).map((option) => option.value))]
      if (many) result.set(name, selected)
      else if (selected.length) result.set(name, selected[0])
    } else if (field instanceof HTMLInputElement && (field.type === 'number' || field.type === 'range')) {
      if (field.value !== '') result.set(name, field.valueAsNumber)
    } else if (data.has(name)) {
      result.set(name, field.value)
    }
  }
  return Object.fromEntries(result)
}
