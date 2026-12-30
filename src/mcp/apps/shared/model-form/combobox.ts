/**
 * The searchable select a form draws for a select of more than ten options:
 * an editable combobox with list autocomplete, after the WAI-ARIA combobox
 * pattern. The textbox (`role="combobox"`) keeps the focus; the option a key
 * moves to is named by `aria-activedescendant`, so a person types to filter
 * and moves through the matches without leaving the field.
 *
 * Keys: Down opens the list on the chosen option, or the first, and moves to
 * the next; Up opens it on the last, and moves to the previous; Alt+Down opens
 * it without moving; Alt+Up and Enter choose the option moved to; Escape
 * closes an open list and empties a closed field; Home and End move to the
 * first and last option once a key has moved into the list, and move the
 * caret otherwise. Typing filters the options and moves to the first match.
 *
 * The value is a hidden input carrying the field's name and id, so the form
 * reads it as it reads any control. Choosing an option, or emptying the
 * field, sets it and fires `input` and `change` on it, which the submit gate
 * and the fields that depend on it (`visibleWhen`) listen for. A prefill
 * sets it through `setValue`, which fires nothing, as a prefill of any other
 * control does.
 */

/** An option of the select: the value the form sends and the label a person reads. */
export interface ComboboxOption {
  value: string
  label: string
}

export interface ComboboxConfig {
  /** The field's name: the hidden input's name and id. */
  name: string
  /** The id of the element whose text names the field, which names the list too. */
  labelId: string
  placeholder: string
  options: ComboboxOption[]
  value?: string | undefined
  required?: boolean | undefined
}

export interface Combobox {
  /** The wrapper to append to the field. */
  element: HTMLElement
  /** The textbox a person types in, which a label names by its id. */
  input: HTMLInputElement
  /** Show `value` as chosen without firing an event, as a prefill does. */
  setValue(value: string): void
}

/** The id of the textbox of the searchable select of field `name`. */
export function comboboxInputId(name: string): string {
  return `${name}-search`
}

export function createCombobox({
  name,
  labelId,
  placeholder,
  options,
  value,
  required
}: ComboboxConfig): Combobox {
  const listId = `${name}-listbox`

  const wrapper = document.createElement('div')
  wrapper.className = 'mr-srselect'

  const hidden = document.createElement('input')
  hidden.type = 'hidden'
  hidden.id = name
  hidden.name = name

  const input = document.createElement('input')
  input.type = 'text'
  input.id = comboboxInputId(name)
  input.className = 'mr-srselect__input'
  input.placeholder = placeholder
  input.autocomplete = 'off'
  input.setAttribute('role', 'combobox')
  input.setAttribute('aria-autocomplete', 'list')
  input.setAttribute('aria-expanded', 'false')
  input.setAttribute('aria-controls', listId)
  if (required) input.setAttribute('aria-required', 'true')

  const listbox = document.createElement('ul')
  listbox.id = listId
  listbox.className = 'mr-srselect__dropdown'
  listbox.setAttribute('role', 'listbox')
  listbox.setAttribute('aria-labelledby', labelId)

  const empty = document.createElement('div')
  empty.className = 'mr-srselect__empty'
  empty.setAttribute('role', 'status')
  empty.textContent = 'No matches'
  empty.hidden = true

  /** The options the list shows now, and the one a key moved to (-1 for none). */
  let shown: ComboboxOption[] = []
  let active = -1
  /** Whether the person typed since the value was last chosen or set. */
  let typed = false

  const labelOf = (v: string): string => options.find((o) => o.value === v)?.label ?? v

  function render(query: string): void {
    const q = query.trim().toLowerCase()
    shown = q ? options.filter((o) => o.label.toLowerCase().includes(q)) : options
    active = -1
    input.removeAttribute('aria-activedescendant')
    listbox.replaceChildren(
      ...shown.map((opt, index) => {
        const item = document.createElement('li')
        item.id = `${name}-option-${index}`
        item.className = 'mr-srselect__option'
        item.setAttribute('role', 'option')
        item.setAttribute('aria-selected', String(opt.value === hidden.value))
        item.textContent = opt.label
        item.dataset.value = opt.value
        // Keep the focus in the textbox: a mousedown would blur it first.
        item.addEventListener('mousedown', (event) => {
          event.preventDefault()
          choose(opt)
        })
        return item
      })
    )
    const open = shown.length > 0
    listbox.style.display = open ? 'block' : 'none'
    empty.hidden = open
    input.setAttribute('aria-expanded', String(open))
  }

  function isOpen(): boolean {
    return input.getAttribute('aria-expanded') === 'true'
  }

  function close(): void {
    listbox.style.display = 'none'
    empty.hidden = true
    active = -1
    input.setAttribute('aria-expanded', 'false')
    input.removeAttribute('aria-activedescendant')
  }

  /** Open the list on every option while the textbox shows the chosen one, on the matches otherwise. */
  function open(): void {
    render(hidden.value && input.value === labelOf(hidden.value) ? '' : input.value)
  }

  function moveTo(index: number): void {
    if (shown.length === 0) return
    active = Math.max(0, Math.min(index, shown.length - 1))
    const items = listbox.children
    for (let i = 0; i < items.length; i++) {
      items[i]!.classList.toggle('mr-srselect__option--active', i === active)
    }
    const item = items[active] as HTMLElement
    input.setAttribute('aria-activedescendant', item.id)
    item.scrollIntoView?.({ block: 'nearest' })
  }

  function announceChange(): void {
    hidden.dispatchEvent(new Event('input', { bubbles: true }))
    hidden.dispatchEvent(new Event('change', { bubbles: true }))
  }

  function choose(opt: ComboboxOption): void {
    input.value = opt.label
    typed = false
    close()
    if (hidden.value === opt.value) return
    hidden.value = opt.value
    announceChange()
  }

  function clear(): void {
    input.value = ''
    typed = false
    if (hidden.value === '') return
    hidden.value = ''
    announceChange()
  }

  input.addEventListener('click', () => {
    if (!isOpen()) open()
  })

  input.addEventListener('input', () => {
    typed = true
    render(input.value)
    if (input.value.trim() === '') clear()
    else moveTo(0)
  })

  input.addEventListener('keydown', (event) => {
    const { key, altKey } = event
    if (key === 'ArrowDown') {
      event.preventDefault()
      if (!isOpen()) {
        open()
        if (!altKey)
          moveTo(
            Math.max(
              0,
              shown.findIndex((o) => o.value === hidden.value)
            )
          )
      } else if (!altKey) {
        moveTo(active + 1)
      }
    } else if (key === 'ArrowUp') {
      event.preventDefault()
      if (altKey) {
        if (isOpen() && active >= 0) choose(shown[active]!)
        else close()
      } else if (!isOpen()) {
        open()
        moveTo(shown.length - 1)
      } else {
        moveTo(active - 1)
      }
    } else if (key === 'Enter') {
      if (isOpen() && active >= 0) {
        event.preventDefault()
        choose(shown[active]!)
      }
    } else if (key === 'Escape') {
      event.preventDefault()
      if (isOpen()) close()
      else clear()
    } else if ((key === 'Home' || key === 'End') && isOpen() && active >= 0) {
      event.preventDefault()
      moveTo(key === 'Home' ? 0 : shown.length - 1)
    }
  })

  // Leaving the field drops a filter nobody chose from: the textbox shows the
  // chosen option again, and a field emptied by hand stays empty.
  input.addEventListener('blur', () => {
    close()
    if (!typed) return
    if (input.value.trim() === '') clear()
    else input.value = hidden.value ? labelOf(hidden.value) : ''
    typed = false
  })

  function setValue(next: string): void {
    hidden.value = next
    input.value = next ? labelOf(next) : ''
    typed = false
  }

  setValue(value ?? '')
  close()

  wrapper.append(hidden, input, listbox, empty)
  return { element: wrapper, input, setValue }
}
