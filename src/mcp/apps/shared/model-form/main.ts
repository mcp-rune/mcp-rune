/**
 * Generic Model Form MCP App — Client-side shared bootstrap.
 *
 * Used by both `new-model-app/ui/app.ts` and `edit-model-app/ui/app.ts`. The
 * mode (create vs update) is set at runtime from the `mode` field on the
 * server's tool result, so the per-app entry point is a thin call into
 * `initModelFormApp()` with no per-app variant logic.
 */

import '../kind-renderers.runtime.js'

import type {
  AppFormFieldDefinition,
  AppFormSchema,
  FormPayload,
  ParentContextPayload
} from '#src/mcp/apps/app-payloads.js'

import {
  clearStatus,
  connectApp,
  drawContent,
  handResultToModel,
  initApp,
  keepDisabledUntilLoaded,
  loadErrorStands,
  parseToolError,
  readToolResult,
  showLoadError,
  showStatus,
  type StatusType
} from '../app-init.js'
import { createApp } from '../apps-client.js'
import { byId, humanize, required } from '../helpers.js'
import { hostFormat, onHostFormatChange } from '../host-format.js'
import { getKindRenderer } from '../kind-renderers.js'
import { isPlainIdentifier } from '../plain-identifier.js'
import { type Combobox, comboboxInputId, createCombobox } from './combobox.js'
import { dayToInput, inputToMoment, momentToInput } from './date-inputs.js'

/** The value of each field, by field name. */
type FieldValues = Record<string, unknown>

/** What a host answers a message or a context update with: `isError` when it refused it. */
type HostAnswer = { isError?: boolean | undefined; [key: string]: unknown }

/** What the status bar adds to a save when nothing reached the model. */
const NOT_TOLD = 'but the host did not take the message, so the assistant was not told'

/**
 * Which form a result is for (`formOf`): the host's id of its tool call, and
 * the mode, model, record and parent the result names.
 */
type FormKey = string

/**
 * What a form has saved, kept for the view's life and applied by every draw
 * of that form, whatever came in between: a load error, the same result
 * again, or another form.
 */
interface SavedByForm {
  /** A create succeeded: the record exists, and Done stays off. */
  created: boolean
  /** The values the form sent, shown over the result's and an edit's baseline. */
  values: FieldValues
  /** What the last save said, said again when the form is drawn. */
  said?: { message: string; type: StatusType }
}

/** A control a field's value is read from and written to. */
type Control = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement

/**
 * Wire up the form app: connects to the MCP host, registers tool-result
 * handlers, renders the form on first result, and routes Done to the
 * appropriate server-side tool.
 */
export async function initModelFormApp(): Promise<void> {
  // ─── State ────────────────────────────────────────────────────────────────

  let formSchema: AppFormSchema | null = null
  let modelName: string | null = null
  let formMode: FormPayload['mode'] = 'create'
  let submitMode: FormPayload['submitMode'] = 'direct' // server-advertised
  let recordId: string | null = null // populated in update mode
  let hiddenValues: FieldValues = {} // server-side prefill not rendered as fields
  let parentContext: ParentContextPayload | null = null // when nested
  let baseline: FieldValues | null = null // the stored record an edit diffs against, as field values
  let submitting = false // a submit call is in flight
  // The form drawn last (`formOf`), kept through a load error; undefined
  // until a form is drawn.
  let drawnFor: FormKey | undefined
  const saved = new Map<FormKey, SavedByForm>() // what each form saved
  const edited = new Set<string>() // the fields the user changed and no save has settled
  const searchables = new Map<string, Combobox>() // the searchable selects, by field
  let visibilityRules: Array<() => void> = [] // re-evaluates each field's visibleWhen
  // The zone the datetime inputs show their moments in: the host's, or the
  // browser's when it names none (`date-inputs.ts`).
  let shownZone: string | undefined

  // ─── MCP App Connection ───────────────────────────────────────────────────

  const app = createApp({ name: 'Model Form', version: '1.0.0' })

  app.addEventListener('toolinput', (params) => {
    if (params?.arguments) {
      prefillForm(params.arguments)
    }
  })

  app.addEventListener('toolresult', (result) => {
    // Partial: a later result may carry only the values to fill in.
    const { data, error } = readToolResult<Partial<FormPayload>>(result, statusBar)
    if (!data) {
      showLoadError(statusBar, error, {
        title: byId('form-title'),
        container: byId('model-form')
      })
      // The form is gone: the next result that carries its schema draws it
      // anew, the same form's included, and only that ends the error.
      return
    }

    // A host may deliver a form's result again, as when it re-renders the
    // conversation: the form already drawn keeps what the user typed, and
    // takes only the values of the fields they left alone. A result that
    // carries no schema fills in the form drawn.
    const form = data.schema ? formOf(data) : drawnFor
    const redelivered = form === drawnFor && !loadErrorStands()
    const before = baseline

    if (data.schema && !redelivered) {
      formSchema = data.schema
      modelName = data.schema.model
      formMode = data.mode || 'create'
      submitMode = data.submitMode || 'direct'
      recordId = data.recordId || null
      hiddenValues = data.hiddenValues || {}
      parentContext = data.parentContext || null
      drawnFor = form
      edited.clear()
      const { schema } = data
      drawContent(statusBar, () => renderForm(schema))
      // The status bar says what this form last saved, or nothing: never
      // what another form said, whenever it was said. It may already say it,
      // kept by `drawContent`: once is enough.
      const said = saved.get(form!)?.said
      if (!said) clearStatus(statusBar)
      else if (statusBar.textContent !== said.message)
        showStatus(statusBar, said.message, said.type)
    }
    if (data.schema) {
      if (formMode === 'update') {
        const unset = Object.fromEntries(data.schema.fields.map((f) => [f.name, null]))
        prefillForm({ ...unset, ...data.defaults })
      } else if (data.defaults) {
        prefillForm(data.defaults)
      }
    } else {
      prefillForm(data.defaults || data)
    }
    // What the form saved is shown over what the result carries.
    if (drawnFor !== undefined) prefillForm(saved.get(drawnFor)?.values)
    updateSubmitGate()
    // An edit diffs against the stored record: a field the user changed keeps
    // the stored value it was changed from.
    const kept = Object.fromEntries([...edited].map((name) => [name, before?.[name] ?? null]))
    baseline = formMode === 'update' ? { ...readFields(), ...kept } : null
  })

  /** Whether the form drawn created its record. */
  function createdHere(): boolean {
    return drawnFor !== undefined && saved.get(drawnFor)?.created === true
  }

  /**
   * Which form a result that carries a schema is for, the one answer the
   * view gives to "same form or another": the re-delivery decision, the key
   * of what a form saved and a submit all read it. It is the host's id of
   * the tool call (`toolInfo.id`, null when it gives none) and what the
   * result names: its mode, its model, for an edit its record, and the parent
   * a create is nested under (the values it fixes, `hiddenValues`, and the
   * record its banner names, `parentContext`). A result that differs in any
   * of them is another form, drawn in full; only a second result the same in
   * all of them is the same form.
   */
  function formOf(data: Partial<FormPayload>): FormKey {
    const id = app.getHostContext()?.toolInfo?.id
    const mode = data.mode || 'create'
    const parent = data.parentContext
    return JSON.stringify([
      id === undefined || id === null ? null : String(id),
      mode,
      data.schema?.model ?? null,
      mode === 'update' ? (data.recordId ?? null) : null,
      Object.entries(data.hiddenValues ?? {}).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
      parent ? [parent.parentModel, parent.parentId] : null
    ])
  }

  initApp(app)
  await connectApp(app)

  // ─── Form Rendering ───────────────────────────────────────────────────────

  /** Field types that render with inline option labels and need stacked layout */
  const STACKED_TYPES = new Set(['checkbox_group', 'multiselect', 'checkbox'])
  const GROUP_TYPES = new Set(['checkbox_group', 'multiselect'])

  /**
   * Tiny CSS attribute-selector escape. Field names are model attribute
   * identifiers (`/^[a-z_][a-z0-9_]*$/i`), so we only need to escape the
   * handful of characters that can occur defensively. Avoids reaching for
   * the browser-only `CSS.escape` global which ESLint's node env doesn't know.
   */
  function cssEscape(value: string): string {
    return String(value).replace(/(["\\])/g, '\\$1')
  }

  /** Render the entire form from a schema, with its fieldsets and fields. */
  function renderForm(schema: AppFormSchema): void {
    const form = byId('model-form')
    form.innerHTML = ''

    // Update header based on mode
    const isUpdate = formMode === 'update'
    byId('form-title').textContent = isUpdate ? `Edit ${humanize(schema.model)}` : schema.title
    byId('form-subtitle').textContent = isUpdate
      ? `Update ${schema.model} details`
      : `Add a new ${schema.model} to your library`

    renderParentContextBanner(form)

    // Group fields by their group key
    const fieldsByGroup = new Map<string, AppFormFieldDefinition[]>()
    for (const field of schema.fields) {
      if (!fieldsByGroup.has(field.group)) {
        fieldsByGroup.set(field.group, [])
      }
      fieldsByGroup.get(field.group)!.push(field)
    }

    // Render fields directly (no fieldset/legend wrappers)
    for (const fieldset of schema.fieldsets) {
      for (const groupKey of fieldset.groups) {
        const groupFields = fieldsByGroup.get(groupKey) || []
        const layout = schema.groupLayouts?.[groupKey] as GroupLayout | undefined
        form.appendChild(renderFieldGroup(groupFields, layout))
      }
    }

    // Wire up conditional visibility for fields with visibleWhen rules
    setupConditionalVisibility(schema.fields)

    // Hook required-field gating to enable/disable the submit button live.
    setupSubmitGating(schema.fields)

    // Show action buttons
    byId('form-actions').style.display = 'flex'
  }

  /**
   * Render the nested-parent context banner above the form when the server
   * resolved a parent record. The server already humanized the parent label;
   * we just frame it as "Adding {modelName} to {label}".
   */
  function renderParentContextBanner(form: HTMLElement): void {
    if (!parentContext || !parentContext.label) return
    const banner = document.createElement('div')
    banner.className = 'mr-banner'
    banner.dataset.parentModel = parentContext.parentModel
    banner.dataset.parentId = parentContext.parentId

    const heading = document.createElement('strong')
    heading.textContent = `${humanize(parentContext.parentModel)}:`

    const value = document.createElement('span')
    value.textContent = parentContext.label

    banner.appendChild(heading)
    banner.appendChild(value)
    form.appendChild(banner)
  }

  /** How a group lays its fields out, e.g. `{ type: 'row' }`; the deployer's, so read loosely. */
  type GroupLayout = { type?: unknown }

  /** Render a group of fields, in a row when its layout asks for one. */
  function renderFieldGroup(
    fields: AppFormFieldDefinition[],
    layout: GroupLayout | undefined
  ): DocumentFragment | HTMLElement {
    if (layout?.type === 'row') {
      const row = document.createElement('div')
      row.className = 'mr-field-row'
      for (const field of fields) row.appendChild(renderField(field))
      return row
    }

    // Default: render fields sequentially
    const fragment = document.createDocumentFragment()
    for (const field of fields) fragment.appendChild(renderField(field))
    return fragment
  }

  /** Render a single form field, from its definition in the schema, into its container. */
  function renderField(field: AppFormFieldDefinition): HTMLElement {
    const container = document.createElement('div')
    container.className = STACKED_TYPES.has(field.type) ? 'mr-field mr-field--stacked' : 'mr-field'
    container.dataset.field = field.name

    // Label. A checkbox is named by the label that wraps it, so it has no
    // other; a group of checkboxes is named by this text through its id; a
    // searchable select by a label for the textbox a person types in.
    if (field.type !== 'checkbox') {
      const grouped = GROUP_TYPES.has(field.type)
      const label = document.createElement(grouped ? 'span' : 'label')
      label.id = labelId(field.name)
      if (grouped) label.className = 'mr-flabel'
      else label.setAttribute('for', isSearchable(field) ? comboboxInputId(field.name) : field.name)
      label.textContent = field.label
      if (field.required) label.appendChild(requiredMark())
      container.appendChild(label)
    }

    // Input element based on type
    switch (field.type) {
      case 'text':
      case 'url':
      case 'email':
      case 'date':
      case 'datetime-local':
      case 'time':
      case 'color':
        container.appendChild(createInput(field))
        break
      case 'number':
        container.appendChild(createNumberInput(field))
        break
      case 'textarea':
        container.appendChild(createTextarea(field))
        break
      case 'select':
        container.appendChild(
          isSearchable(field) ? createSearchableSelect(field) : createSelect(field)
        )
        break
      case 'multiselect':
        container.appendChild(createMultiselect(field))
        break
      case 'checkbox_group':
        container.appendChild(createCheckboxGroup(field))
        break
      case 'checkbox':
        container.appendChild(createCheckbox(field))
        break
      case 'file':
        // Skip file fields in the generic form (base64 uploads not supported in MCP Apps)
        break
      default:
        // Surface the silent fallback so future drift between the server-side
        // schema generator and this switch is visible in devtools. validateRegistries
        // catches every model-driven case at boot; this warning fires only when
        // the server emits a field.type the client doesn't recognise — i.e. when
        // someone added a new kind in src/mcp/models/kinds/ but forgot to wire it here.
        console.warn(
          `[mcp-rune] Unknown field.type "${field.type}" for field "${field.name}". ` +
            `Rendering as <input type="text">. Add a case to renderField() in shared/model-form/main.ts.`
        )
        container.appendChild(createInput(field))
    }

    if (field.optionsError || field.optionsTotal) {
      const hint = document.createElement('span')
      hint.className = 'mr-fhint'
      hint.id = `${field.name}-hint`
      hint.textContent = field.optionsError
        ? `The options could not be read: ${field.optionsError}`
        : `Showing ${required(field.options, 'options').length} of ${field.optionsTotal}`
      container.appendChild(hint)
      for (const control of controlsIn(container)) describeBy(control, hint.id)
    }

    return container
  }

  /** The id of the element that names a field. */
  function labelId(name: string): string {
    return `${name}-label`
  }

  function requiredMark(): HTMLElement {
    const req = document.createElement('span')
    req.className = 'mr-flabel__req'
    req.textContent = ' *'
    return req
  }

  /** Whether a select has more options than a native select shows well: it is searched. */
  function isSearchable(field: AppFormFieldDefinition): boolean {
    return field.type === 'select' && (field.options?.length ?? 0) > 10
  }

  // ─── Field Renderers ─────────────────────────────────────────────────────

  // HTML5 input `type` values we honor directly. Anything outside this set
  // falls back to `text` so we never end up with `type="undefined"`.
  const NATIVE_INPUT_TYPES = new Set([
    'text',
    'url',
    'email',
    'date',
    'datetime-local',
    'time',
    'color'
  ])

  function createInput(field: AppFormFieldDefinition): HTMLInputElement {
    const input = document.createElement('input')
    input.type = NATIVE_INPUT_TYPES.has(field.type) ? field.type : 'text'
    input.id = field.name
    input.name = field.name
    if (field.placeholder) input.placeholder = field.placeholder
    if (field.required) input.required = true
    if (field.default) input.value = String(field.default)
    return input
  }

  function createNumberInput(field: AppFormFieldDefinition): HTMLInputElement {
    const input = document.createElement('input')
    input.type = 'number'
    input.id = field.name
    input.name = field.name
    // Any step: a decimal is a number the field takes, not one between two steps.
    input.step = 'any'
    if (field.placeholder) input.placeholder = field.placeholder
    if (field.validation?.min !== undefined) input.min = String(field.validation.min)
    if (field.validation?.max !== undefined) input.max = String(field.validation.max)
    if (field.default !== undefined) input.value = String(field.default ?? '')
    return input
  }

  function createTextarea(field: AppFormFieldDefinition): HTMLTextAreaElement {
    const textarea = document.createElement('textarea')
    textarea.id = field.name
    textarea.name = field.name
    textarea.rows = 3
    if (field.placeholder) textarea.placeholder = field.placeholder
    return textarea
  }

  /**
   * A native select, in a wrapper that draws its arrow: an arrow drawn as the
   * select's own background image leaves the contrast of its text for a
   * person to judge, where a plain background is measured.
   */
  function createSelect(field: AppFormFieldDefinition): HTMLElement {
    const wrapper = document.createElement('span')
    wrapper.className = 'mr-select'
    const select = document.createElement('select')
    select.id = field.name
    select.name = field.name

    // Blank option
    const blank = document.createElement('option')
    blank.value = ''
    blank.textContent = field.association ? `Select ${field.label.toLowerCase()}…` : `Select…`
    select.appendChild(blank)

    // Options (from enum values or association data)
    if (field.options) {
      for (const opt of field.options) {
        const option = document.createElement('option')
        option.value = opt.value
        option.textContent = opt.label
        if (field.default !== undefined && String(opt.value) === String(field.default)) {
          option.selected = true
        }
        select.appendChild(option)
      }
    }

    wrapper.appendChild(select)
    return wrapper
  }

  function createSearchableSelect(field: AppFormFieldDefinition): HTMLElement {
    const combobox = createCombobox({
      name: field.name,
      labelId: labelId(field.name),
      placeholder: `Search ${field.label.toLowerCase()}…`,
      options: field.options ?? [],
      value: field.default === undefined ? undefined : String(field.default ?? ''),
      required: field.required
    })
    searchables.set(field.name, combobox)
    return combobox.element
  }

  /** The element that holds a group's checkboxes, named by the field's label. */
  function checkboxGroup(field: AppFormFieldDefinition, className: string): HTMLElement {
    const wrapper = document.createElement('div')
    wrapper.className = className
    wrapper.setAttribute('role', 'group')
    wrapper.setAttribute('aria-labelledby', labelId(field.name))
    return wrapper
  }

  function createMultiselect(field: AppFormFieldDefinition): HTMLElement {
    const wrapper = checkboxGroup(field, 'mr-multi')
    wrapper.dataset.field = field.name

    if (!field.options || field.options.length === 0) {
      const empty = document.createElement('span')
      empty.className = 'mr-empty-opts'
      if (!field.optionsError) empty.textContent = `No ${field.label.toLowerCase()} available`
      wrapper.appendChild(empty)
      return wrapper
    }

    for (const opt of field.options) {
      const label = document.createElement('label')
      const cb = document.createElement('input')
      cb.type = 'checkbox'
      cb.name = field.name
      cb.value = opt.value

      const text = document.createElement('span')
      text.textContent = opt.label

      // Color indicator for tags
      if (opt.color) {
        const dot = document.createElement('span')
        dot.className = 'mr-color-dot'
        dot.style.backgroundColor = opt.color
        label.appendChild(cb)
        label.appendChild(dot)
        label.appendChild(text)
      } else {
        label.appendChild(cb)
        label.appendChild(text)
      }

      wrapper.appendChild(label)
    }

    return wrapper
  }

  function createCheckboxGroup(field: AppFormFieldDefinition): HTMLElement {
    const wrapper = checkboxGroup(field, 'mr-checks')

    for (const opt of field.options || []) {
      const label = document.createElement('label')
      const cb = document.createElement('input')
      cb.type = 'checkbox'
      cb.name = field.name
      cb.value = opt.value
      label.appendChild(cb)
      label.appendChild(document.createTextNode(' ' + opt.label))
      wrapper.appendChild(label)
    }

    return wrapper
  }

  function createCheckbox(field: AppFormFieldDefinition): HTMLElement {
    const label = document.createElement('label')
    label.className = 'mr-checks__opt'
    const cb = document.createElement('input')
    cb.type = 'checkbox'
    cb.id = field.name
    cb.name = field.name
    label.appendChild(cb)
    label.appendChild(document.createTextNode(' ' + field.label))
    if (field.required) label.appendChild(requiredMark())
    return label
  }

  // ─── Conditional Visibility ──────────────────────────────────────────────

  /**
   * Set up conditional visibility for fields with visibleWhen rules.
   *
   * A field with `visibleWhen: { field: 'status', equals: 'active' }` is
   * shown only when the controlling field has the specified value. The rule
   * also supports `notEquals` for inverse conditions.
   */
  function setupConditionalVisibility(fields: AppFormFieldDefinition[]): void {
    visibilityRules = []
    const conditionalFields = fields.filter((f) => f.visibleWhen)
    if (conditionalFields.length === 0) return

    const form = byId('model-form')

    for (const field of conditionalFields) {
      const rule = field.visibleWhen!
      const controlEl = form.querySelector<Control>(`[name="${rule.field}"]`)
      if (!controlEl) continue

      const container = fieldContainer(form, field.name)
      if (!container) continue

      const evaluate = () => {
        const val = controlEl.value
        let visible = true
        if (rule.equals !== undefined) visible = val === String(rule.equals)
        if (rule.notEquals !== undefined) visible = val !== String(rule.notEquals)
        container.style.display = visible ? '' : 'none'
      }

      controlEl.addEventListener('change', evaluate)
      controlEl.addEventListener('input', evaluate)
      visibilityRules.push(evaluate)
      evaluate() // Initial evaluation
    }
  }

  // ─── Submit Gating ───────────────────────────────────────────────────────

  /**
   * Wire `input` / `change` listeners on every required-field control so the
   * submit button reflects validity in real time. Idempotent — each call wipes
   * the existing listeners by recreating the button (cheap and avoids leaks).
   */
  function setupSubmitGating(fields: AppFormFieldDefinition[]): void {
    const form = byId('model-form')
    for (const field of fields) {
      if (!field.required) continue
      // multiselect / checkbox_group have one input per option — bind to all.
      const inputs = form.querySelectorAll(`[name="${field.name}"]`)
      for (const input of inputs) {
        input.addEventListener('input', updateSubmitGate)
        input.addEventListener('change', updateSubmitGate)
      }
    }
    updateSubmitGate()
  }

  /**
   * Toggle the `[disabled]` attribute on the Done button based on whether all
   * required fields currently hold a non-empty value. Cheap to call from any
   * change handler — there's no full form serialization in the hot path.
   * Done is also off while a submit is in flight, and for good once a create
   * has succeeded, so a second click never sends the record again. Then it is
   * off as `aria-disabled`, with its click ignored, rather than `disabled`: a
   * disabled button drops the focus to the page, where a person who pressed
   * Done would be left after the save or the refusal.
   */
  function updateSubmitGate(): void {
    const btn = document.getElementById('btn-done') as HTMLButtonElement | null
    if (!btn) return
    // A load error took the form away: Done stays off until a result draws
    // it again (`drawContent`), whatever a submit that was in flight answers.
    if (loadErrorStands()) {
      keepDisabledUntilLoaded(btn)
      return
    }
    if (submitting || createdHere()) {
      btn.setAttribute('aria-disabled', 'true')
      btn.disabled = false
      return
    }
    btn.removeAttribute('aria-disabled')
    if (!formSchema) {
      btn.disabled = false
      return
    }
    const form = byId('model-form')
    const requiredFields = formSchema.fields.filter((f) => f.required)
    for (const field of requiredFields) {
      // Skip fields hidden by visibleWhen — they're not part of "required" right now.
      const container = fieldContainer(form, field.name)
      if (container && container.style.display === 'none') continue
      if (!hasValue(form, field)) {
        btn.disabled = true
        return
      }
    }
    btn.disabled = false
  }

  /**
   * Whether the in-DOM controls for `field` currently hold a non-empty value.
   * Handles the special shapes (multiselect / checkbox_group, checkbox) without
   * routing through the slow `collectFormData` pipeline.
   */
  function hasValue(form: HTMLElement, field: AppFormFieldDefinition): boolean {
    switch (field.type) {
      case 'multiselect':
      case 'checkbox_group':
        return form.querySelectorAll(`input[name="${field.name}"]:checked`).length > 0
      case 'checkbox':
        return form.querySelector<HTMLInputElement>(`#${cssEscape(field.name)}`)?.checked === true
      default: {
        const el = form.querySelector<Control>(`#${cssEscape(field.name)}`)
        if (!el) return false
        return el.value !== undefined && el.value !== null && String(el.value).trim() !== ''
      }
    }
  }

  // ─── Form Data Collection ────────────────────────────────────────────────

  const isEmpty = (val: unknown): boolean =>
    val === null || val === false || (Array.isArray(val) && !val.length)

  /**
   * The fields to submit. A create sends the fields the user filled; an edit
   * sends every field whose value differs from the stored record, a
   * cleared one as `null`, which the update tool passes through to the
   * backend to clear the attribute.
   */
  function collectFormData(): FieldValues {
    const values = readFields()
    const data: FieldValues = {}
    for (const [name, val] of Object.entries(values)) {
      const changed = baseline && JSON.stringify(val) !== JSON.stringify(baseline[name] ?? null)
      if (baseline ? changed : !isEmpty(val)) data[name] = val
    }
    return data
  }

  /**
   * Every visible field's current value: `null` when empty, a boolean for a
   * checkbox, an array for a multiselect or checkbox group.
   */
  function readFields(): FieldValues {
    if (!formSchema) return {}

    const data: FieldValues = {}

    const form = byId('model-form')

    for (const field of formSchema.fields) {
      // Skip conditionally hidden fields
      const container = fieldContainer(form, field.name)
      if (container && container.style.display === 'none') continue

      switch (field.type) {
        case 'checkbox_group':
        case 'multiselect': {
          // A multiselect's values are ids, sent as numbers where they are numbers.
          const checked: (string | number)[] = []
          for (const cb of checkboxesOf(form, field.name, ':checked')) {
            const id = Number(cb.value)
            checked.push(field.type === 'multiselect' && !isNaN(id) ? id : cb.value)
          }
          data[field.name] = checked
          break
        }
        case 'checkbox': {
          const el = controlOf<HTMLInputElement>(field.name)
          if (el) data[field.name] = el.checked
          break
        }
        case 'file':
          // Skip file fields
          break
        default: {
          const el = controlOf(field.name)
          if (!el) break
          const val = el.value.trim()
          if (val === '') {
            data[field.name] = null
            break
          }

          // A moment is the one its wall time names in the zone it is shown in.
          if (field.type === 'datetime-local') {
            data[field.name] = inputToMoment(val, shownZone)?.toISOString() ?? val
            break
          }

          // Route through the bidirectional kind descriptor when the field's
          // model kind is known. Falls back to the legacy number/text coercion
          // when the schema didn't propagate `kind` (e.g. association selects).
          if (field.kind) {
            const k = getKindRenderer(field.kind, field.format)
            data[field.name] = k.serialize(k.fromInput(val))
          } else if (field.type === 'number' || field.type === 'select') {
            const num = Number(val)
            data[field.name] = !isNaN(num) && val !== '' ? num : val
          } else {
            data[field.name] = val
          }
        }
      }
    }

    return data
  }

  // ─── Form Prefill ────────────────────────────────────────────────────────

  /**
   * Prefill form fields from a values object. On an edit an empty value
   * empties its control, so a stored null never shows the model's default.
   */
  function prefillForm(values: FieldValues | undefined): void {
    if (!values) return
    const form = byId('model-form')
    const fieldByName = new Map((formSchema?.fields ?? []).map((f) => [f.name, f]))

    for (const [key, val] of Object.entries(values)) {
      if (edited.has(key)) continue
      const empty = val === null || val === undefined || val === ''
      if (empty && formMode !== 'update') continue
      const field = fieldByName.get(key)

      // Handle checkbox groups and multiselects
      const list: unknown[] | null = Array.isArray(val) ? val : null
      if (list || (empty && GROUP_TYPES.has(field?.type ?? ''))) {
        for (const cb of checkboxesOf(form, key)) {
          cb.checked = !!list && (list.includes(cb.value) || list.includes(Number(cb.value)))
        }
        continue
      }

      // Handle regular inputs and selects, routing API value through the
      // bidirectional kind descriptor so kinds like `datetime` / `date` / `time`
      // land in the right HTML <input> shape.
      const input = controlOf<HTMLInputElement>(key)
      if (!input) continue

      const searchable = searchables.get(key)
      if (searchable) {
        searchable.setValue(empty ? '' : String(val))
      } else if (input.type === 'checkbox') {
        input.checked = val === true || val === 'true'
      } else if (empty) {
        input.value = ''
      } else if (input.type === 'date') {
        input.value = dayToInput(val)
      } else if (input.type === 'datetime-local') {
        input.value = momentToInput(val, shownZone)
      } else if (field?.kind) {
        const k = getKindRenderer(field.kind, field.format)
        input.value = k.toInput(k.parse(val))
      } else {
        input.value = String(val)
      }
    }
    // A prefill fires no event: the fields that depend on one are shown anew here.
    for (const evaluate of visibilityRules) evaluate()
  }

  // ─── Time Zone ───────────────────────────────────────────────────────────

  // The host context was applied on connecting, before any result is drawn.
  shownZone = hostFormat().timeZone

  // A host that changes its time zone while the form is open: each datetime
  // input keeps the moment it shows, written as that moment reads in the new
  // zone, so a field left alone still holds the stored moment.
  onHostFormatChange(() => {
    const before = shownZone
    shownZone = hostFormat().timeZone
    if (before === shownZone) return
    for (const input of byId('model-form').querySelectorAll<HTMLInputElement>(
      'input[type="datetime-local"]'
    )) {
      const moment = inputToMoment(input.value, before)
      if (moment) input.value = momentToInput(moment, shownZone)
    }
  })

  // ─── Lookups ─────────────────────────────────────────────────────────────

  /** The control with this field's name as its id, typed as the control the field renders. */
  function controlOf<T extends Control = Control>(name: string): T | null {
    return document.getElementById(name) as T | null
  }

  /** The controls a person fills in a field's container: no hidden value, no group. */
  function controlsIn(container: Element): NodeListOf<HTMLElement> {
    return container.querySelectorAll<HTMLElement>('input:not([type="hidden"]), select, textarea')
  }

  /** Add `id` to what describes `el`. */
  function describeBy(el: Element, id: string): void {
    const ids = (el.getAttribute('aria-describedby') ?? '').split(/\s+/).filter(Boolean)
    if (!ids.includes(id)) el.setAttribute('aria-describedby', [...ids, id].join(' '))
  }

  /** Take `id` out of what describes `el`. */
  function undescribeBy(el: Element, id: string): void {
    const ids = (el.getAttribute('aria-describedby') ?? '')
      .split(/\s+/)
      .filter((i) => i && i !== id)
    if (ids.length) el.setAttribute('aria-describedby', ids.join(' '))
    else el.removeAttribute('aria-describedby')
  }

  /** The container a field is rendered in. */
  function fieldContainer(form: HTMLElement, name: string): HTMLElement | null {
    return form.querySelector<HTMLElement>(`.mr-field[data-field="${name}"]`)
  }

  /** The checkboxes of a multiselect or checkbox group: all of them, or those in `state`. */
  function checkboxesOf(
    form: HTMLElement,
    name: string,
    state: '' | ':checked' = ''
  ): NodeListOf<HTMLInputElement> {
    return form.querySelectorAll<HTMLInputElement>(`input[name="${name}"]${state}`)
  }

  // ─── Status & Errors ─────────────────────────────────────────────────────

  const statusBar = byId('status-bar')
  for (const type of ['input', 'change']) {
    byId('model-form').addEventListener(type, (event) => {
      clearStatus(statusBar)
      const name = (event.target as Element | null)?.closest<HTMLElement>('.mr-field')?.dataset
        .field
      if (name) edited.add(name)
    })
  }

  /**
   * Field errors are tied to their controls: each control of a refused field
   * is `aria-invalid` and described by the message shown beside it, so a
   * screen reader reads the message on the control.
   */
  function clearFieldErrors(): void {
    const form = byId('model-form')
    for (const el of form.querySelectorAll<HTMLElement>('.mr-field--error')) {
      el.classList.remove('mr-field--error')
      const errMsg = el.querySelector('.mr-field__err')
      if (errMsg) errMsg.remove()
      for (const control of describedIn(el)) {
        control.removeAttribute('aria-invalid')
        undescribeBy(control, errorId(el.dataset.field ?? ''))
      }
    }
  }

  function errorId(name: string): string {
    return `${name}-error`
  }

  /** What a field's message describes: its controls, and the group that holds them. */
  function describedIn(container: Element): HTMLElement[] {
    return [...container.querySelectorAll<HTMLElement>('[role="group"]'), ...controlsIn(container)]
  }

  function showFieldError(fieldName: string, message: string): void {
    const form = byId('model-form')
    // Find by data-field attribute on container or by input name
    let container: Element | null = fieldContainer(form, fieldName)
    if (!container) {
      const field = form.querySelector(`[name="${fieldName}"]`)
      if (!field) return
      container = field.closest('.mr-field')
    }
    if (!container) return

    container.classList.add('mr-field--error')
    const errEl = document.createElement('div')
    errEl.className = 'mr-field__err'
    errEl.id = errorId(fieldName)
    errEl.textContent = message
    container.appendChild(errEl)
    for (const control of describedIn(container)) {
      if (control.getAttribute('role') !== 'group') control.setAttribute('aria-invalid', 'true')
      describeBy(control, errEl.id)
    }
  }

  /** Move the focus to the first field, in the order a person reads them, that carries an error. */
  function focusFirstInvalid(): void {
    const first = byId('model-form').querySelector('.mr-field--error')
    if (first) controlsIn(first)[0]?.focus()
  }

  /**
   * The visible number fields whose value breaks what the model declared of
   * them, with the view's own message: below its `min`, above its `max`, or
   * not a number at all. Nothing else is judged before sending: what a
   * browser alone refuses (a step, an address it dislikes) is a value the
   * backend may take, in the browser's language, so it is sent, and a
   * refusal of the backend is marked on its field.
   */
  function refusedBeforeSending(): Array<[string, string]> {
    const form = byId('model-form')
    const refused: Array<[string, string]> = []
    for (const field of formSchema?.fields ?? []) {
      if (field.type !== 'number') continue
      const container = fieldContainer(form, field.name)
      if (!container || container.style.display === 'none') continue
      const input = controlOf<HTMLInputElement>(field.name)
      const message = input && numberRefusal(field, input)
      if (message) refused.push([field.name, message])
    }
    return refused
  }

  /** Why a number field's value is refused before sending, or null when it is not. */
  function numberRefusal(field: AppFormFieldDefinition, input: HTMLInputElement): string | null {
    // Text a number input cannot read leaves its value empty, and only says so here.
    if (input.validity?.badInput) return `${field.label} must be a number`
    const text = input.value.trim()
    if (text === '') return null
    const value = Number(text)
    if (Number.isNaN(value)) return `${field.label} must be a number`
    const min = bound(field.validation?.min)
    const max = bound(field.validation?.max)
    if (min !== null && value < min) return `${field.label} must be at least ${min}`
    if (max !== null && value > max) return `${field.label} must be at most ${max}`
    return null
  }

  /** A declared bound as a number, or null when none is declared. */
  function bound(declared: unknown): number | null {
    if (declared === undefined || declared === null || declared === '') return null
    const value = Number(declared)
    return Number.isNaN(value) ? null : value
  }

  // ─── Button Handlers ─────────────────────────────────────────────────────

  byId('btn-done').addEventListener('click', async () => {
    if (submitting || createdHere() || loadErrorStands()) return
    submitting = true
    updateSubmitGate()
    try {
      await submit()
    } finally {
      submitting = false
      updateSubmitGate()
    }
  })

  async function submit(): Promise<void> {
    clearFieldErrors()
    clearStatus(statusBar)

    const fields = collectFormData()

    // Basic client-side required-field check (defensive — the submit gate
    // should already disable the button, but a hidden-via-visibleWhen field
    // can sneak through if the user re-shows it without input).
    if (formSchema) {
      const values = readFields()
      const requiredFields = formSchema.fields.filter((f) => f.required)
      const missing = requiredFields.filter((f) => f.name in values && isEmpty(values[f.name]))
      if (missing.length > 0) {
        for (const f of missing) {
          showFieldError(f.name, `${f.label} is required`)
        }
        showStatus(
          statusBar,
          `${missing.length} required field${missing.length !== 1 ? 's' : ''} missing`,
          'error'
        )
        focusFirstInvalid()
        return
      }
    }

    const refused = refusedBeforeSending()
    if (refused.length > 0) {
      for (const [name, message] of refused) showFieldError(name, message)
      const n = refused.length
      showStatus(statusBar, `${n} field${n !== 1 ? 's are' : ' is'} not valid`, 'error')
      focusFirstInvalid()
      return
    }

    const label = humanize(required(modelName, 'model'))

    if (submitMode === 'collect') {
      // Center-of-Control flow: the form stages the data into FormDataStore
      // and the LLM owns the review/confirm/submit handoff. Surfaced via the
      // built-in centerOfControlExtension.
      showStatus(statusBar, 'Saving form data…', 'info')
      try {
        const result = await app.callServerTool({
          name: 'collect_form_data',
          arguments: { model: modelName, fields, mode: formMode }
        })
        const { error } = readToolResult(result, statusBar)
        if (error) {
          showStatus(statusBar, error, 'error')
          return
        }
        await handResultToModel(app, result)
        const summary = `${label} form data collected — ready for review`
        showStatus(statusBar, summary, 'success')
        app.sendLog({ level: 'info', data: { type: 'completed', summary } })
      } catch (err) {
        showStatus(statusBar, 'Error: ' + (err as Error).message, 'error')
      }
      return
    }

    // Standard flow: form submission calls create_model / update_model directly.
    // The form, its model and its record are taken before anything is awaited:
    // what the save answers is of that form, whichever form is drawn by then.
    const form = required(drawnFor, 'form')
    const model = modelName
    const record = recordId
    const isUpdate = formMode === 'update'
    const kept = saved.get(form) ?? { created: false, values: {} }
    delete kept.said // a save that is refused says nothing on a later draw
    const toolName = isUpdate ? 'update_model' : 'create_model'
    const verbing = isUpdate ? 'Updating' : 'Creating'
    showStatus(statusBar, `${verbing} ${label.toLowerCase()}…`, 'info')
    // The status bar is the form's on screen: another form drawn since says
    // nothing of this save, which is kept and said when its form is drawn.
    const onScreen = () => drawnFor === form

    try {
      const attributes = { ...hiddenValues, ...fields }
      const toolArgs: Record<string, unknown> = { model, attributes }
      if (isUpdate && record) {
        toolArgs.record_id = String(record)
      }
      const result = await app.callServerTool({ name: toolName, arguments: toolArgs })

      // Surface server-side validation errors (422) as inline field errors when possible.
      const errorPayload = parseToolError(result)
      if (errorPayload) {
        if (!onScreen()) return
        const { fieldErrors, message } = errorPayload
        for (const [name, msg] of Object.entries(fieldErrors)) {
          showFieldError(name, msg)
        }
        showStatus(statusBar, message || 'Submission failed', 'error')
        focusFirstInvalid()
        return
      }

      // What was sent is saved: the form shows it and an edit diffs against it
      // (update_model's result carries no record, only its id). A field the
      // person changed after the submit started stays edited, and is sent by
      // the next Done. A form drawn again reads all of it from `saved`.
      const summary = isUpdate ? `${label} updated` : `${label} created`
      kept.values = { ...kept.values, ...fields }
      kept.created ||= !isUpdate
      kept.said = { message: summary, type: 'success' }
      saved.set(form, kept)
      if (onScreen()) {
        if (isUpdate) baseline = { ...baseline, ...fields }
        const now = readFields()
        for (const [name, value] of Object.entries(fields)) {
          if (JSON.stringify(now[name] ?? null) === JSON.stringify(value)) edited.delete(name)
        }
        showStatus(statusBar, summary, 'success')
      }
      const id = isUpdate ? record : readToolResult<{ id?: unknown }>(result, statusBar).data?.id
      // What is sent as the user names the record's id only when it is a plain
      // identifier: an id is backend text, which must not speak for the person.
      const named = isPlainIdentifier(id) ? ` (id ${String(id)})` : ''
      // The save is done: Done does not wait on the host to take the message.
      void tellModel(`${summary} in the form${named}.`, summary, kept, onScreen)
    } catch (err) {
      if (onScreen()) showStatus(statusBar, 'Error: ' + (err as Error).message, 'error')
    }
  }

  /**
   * Tell the model what a direct save did. A host that takes messages
   * (`message` in its capabilities) adds it to the conversation; one that
   * takes only context updates holds it for the model's next turn; one that
   * takes neither is sent a log, which reaches no model, and the status bar
   * says so. A host that refuses the message, or the context update, is told
   * the next way down. What the status bar said is kept in the form's
   * `record` for a later draw, and said now only while `onScreen`.
   */
  async function tellModel(
    text: string,
    summary: string,
    record: SavedByForm,
    onScreen: () => boolean
  ): Promise<void> {
    const host = app.getHostCapabilities()
    const content = [{ type: 'text' as const, text }]
    if (host?.message && (await delivered(() => app.sendMessage({ role: 'user', content })))) {
      return
    }
    if (host?.updateModelContext && (await delivered(() => app.updateModelContext({ content })))) {
      return
    }
    // The record is saved; the person is told that the assistant was not, as
    // the workflow panel says a refused message, and the log is all that is left.
    const message = `${summary}, ${NOT_TOLD}`
    record.said = { message, type: 'error' }
    if (onScreen()) showStatus(statusBar, message, 'error')
    app.sendLog({ level: 'info', data: { type: 'completed', summary } })
  }

  /**
   * Whether the host took what was sent: a host that rejects it, or cannot
   * deliver it, answers `isError` (as the workflow panel reads a message's
   * answer) or fails the call.
   */
  async function delivered(send: () => Promise<HostAnswer>): Promise<boolean> {
    try {
      return (await send()).isError !== true
    } catch {
      return false
    }
  }
}
