/**
 * The paths of the views that no served journey reaches
 *
 * `bundled-views.spec.ts` drives the views through a server whose models are
 * the bookshelf's, so a view only ever receives what those models produce: a
 * form of text fields, a select and a checkbox, a show of one record, a pick
 * of one model. The views draw more than that. Here each view is mounted
 * from its source against a scripted host (`view-source-harness.ts`) and
 * sent, as its tool result, a payload of the shape `app-payloads.ts`
 * declares: a form with every field type, a nested parent and a row layout;
 * a form whose submit the server refuses, by field; a form that stages its
 * data for review; a show of several records, one unreadable; a pick across
 * a group of models.
 *
 * Without it, those branches of the views were run by no test.
 */

import type { CallToolResult } from '@modelcontextprotocol/client'
import { fireEvent, waitFor, within } from '@testing-library/dom'

import type {
  AppFormFieldDefinition,
  FormPayload,
  PickPayload,
  ShowPayload
} from '#src/mcp/apps/app-payloads.js'

import {
  assertEveryBundleBuilt,
  bundleHtml,
  type CallTool,
  jsonResult,
  type MountedView
} from './view-harness.js'
import { mountView } from './view-source-harness.js'

beforeAll(assertEveryBundleBuilt)

const views: MountedView[] = []

afterEach(async () => {
  await Promise.all(views.splice(0).map((view) => view.close()))
})

/** Mount a view against a host whose tools answer what `callTool` scripts, and send it `payload`. */
async function render(
  app: string,
  payload: object,
  callTool: CallTool = async () => jsonResult({})
) {
  const view = await mountView(bundleHtml(app), callTool)
  views.push(view)
  await view.sendToolResult(jsonResult(payload))
  return { view, screen: within(view.document.body) }
}

function failure(payload?: unknown): CallToolResult {
  const text = typeof payload === 'string' ? payload : JSON.stringify(payload)
  return { isError: true, content: payload === undefined ? [] : [{ type: 'text', text }] }
}

const PROJECTS = Array.from({ length: 12 }, (_, index) => ({
  value: String(index + 1),
  label: `Project ${index + 1}`
}))

function field(
  name: string,
  type: string,
  rest: Partial<AppFormFieldDefinition> = {}
): AppFormFieldDefinition {
  const label = name.replace(/_ids?$/, '').replace(/_/g, ' ')
  return {
    name,
    type,
    label: label[0]!.toUpperCase() + label.slice(1),
    group: 'main',
    required: false,
    ...rest
  }
}

const TASK_FIELDS: AppFormFieldDefinition[] = [
  field('title', 'text', { required: true, placeholder: 'What needs doing' }),
  field('notes', 'textarea', { placeholder: 'Anything else' }),
  field('estimate', 'number', { validation: { min: 1, max: 40 }, default: 2 }),
  field('status', 'select', {
    default: 'todo',
    options: [
      { value: 'todo', label: 'To do' },
      { value: 'scheduled', label: 'Scheduled' },
      { value: 'done', label: 'Done' }
    ]
  }),
  field('due_on', 'date', {
    group: 'schedule',
    visibleWhen: { field: 'status', equals: 'scheduled' }
  }),
  field('starts_at', 'time', { group: 'schedule' }),
  field('project_id', 'select', {
    options: PROJECTS,
    association: { model: 'project', endpoint: '/projects', labelField: 'name' }
  }),
  field('tag_ids', 'multiselect', {
    options: [
      { value: '1', label: 'Urgent', color: '#c0392b' },
      { value: '2', label: 'Home' }
    ]
  }),
  field('channels', 'checkbox_group', {
    options: [
      { value: 'email', label: 'Email' },
      { value: 'chat', label: 'Chat' }
    ]
  }),
  field('reviewer_ids', 'multiselect', { options: [] }),
  field('pinned', 'checkbox'),
  field('effort', 'slider'),
  field('attachment', 'file')
]

function taskForm(overrides: Partial<FormPayload> = {}): FormPayload {
  return {
    schema: {
      model: 'task',
      title: 'Create Task',
      fieldsets: [
        {
          key: 'task',
          title: 'Task',
          description: '',
          required: true,
          groups: ['main', 'schedule']
        }
      ],
      fields: TASK_FIELDS,
      groupLayouts: { schedule: { type: 'row' } }
    },
    defaults: {},
    mode: 'create',
    submitMode: 'direct',
    ...overrides
  }
}

function fieldOf(view: MountedView, name: string): HTMLElement {
  return view.document.querySelector(`.mr-field[data-field="${name}"]`) as HTMLElement
}

function status(view: MountedView): string | null {
  return view.document.getElementById('status-bar')!.textContent
}

describe('a form with every kind of field', () => {
  it('draws a control for each field type, and a text input for a type it does not know', async () => {
    const { view, screen } = await render('new-model-app', taskForm())

    expect(await screen.findByRole('heading', { name: 'Create Task' })).toBeTruthy()
    expect((screen.getByRole('textbox', { name: /Title/ }) as HTMLInputElement).required).toBe(true)
    expect(screen.getByPlaceholderText('Anything else').tagName).toBe('TEXTAREA')

    const estimate = screen.getByRole('spinbutton', { name: 'Estimate' }) as HTMLInputElement
    expect([estimate.min, estimate.max, estimate.value]).toEqual(['1', '40', '2'])
    expect((screen.getByRole('combobox', { name: 'Status' }) as HTMLSelectElement).value).toBe(
      'todo'
    )

    expect(within(fieldOf(view, 'tag_ids')).getAllByRole('checkbox')).toHaveLength(2)
    expect(fieldOf(view, 'tag_ids').querySelector('.mr-color-dot')).toBeTruthy()
    expect(within(fieldOf(view, 'channels')).getByRole('checkbox', { name: 'Chat' })).toBeTruthy()
    expect(fieldOf(view, 'reviewer_ids').textContent).toContain('No reviewer available')
    expect(screen.getByRole('checkbox', { name: /Pinned/ })).toBeTruthy()

    // A type the form does not know is still a field a person can fill, and says so in the console.
    expect((fieldOf(view, 'effort').querySelector('input') as HTMLInputElement).type).toBe('text')
    expect(view.consoleOutput()).toContain('Unknown field.type "slider" for field "effort"')
    // A file cannot be sent through a tool call: the field has its label and no control.
    expect(fieldOf(view, 'attachment').querySelector('input')).toBeNull()
  })

  it('lays a group out in a row when the schema asks for one', async () => {
    const { view, screen } = await render('new-model-app', taskForm())
    await screen.findByRole('heading', { name: 'Create Task' })

    const row = view.document.querySelector('.mr-field-row')!
    expect([...row.children].map((child) => (child as HTMLElement).dataset.field)).toEqual([
      'due_on',
      'starts_at'
    ])
  })

  it('names the parent record a nested form adds to', async () => {
    const parentContext = { parentModel: 'project', parentId: '3', label: 'Website relaunch' }
    const { view, screen } = await render('new-model-app', taskForm({ parentContext }))
    await screen.findByRole('heading', { name: 'Create Task' })

    const banner = view.document.querySelector('.mr-banner') as HTMLElement
    expect(banner.textContent).toBe('Project:Website relaunch')
    expect(banner.dataset).toMatchObject({ parentModel: 'project', parentId: '3' })
  })

  it('shows a field only while the field it depends on has the value it names', async () => {
    const { view, screen } = await render('new-model-app', taskForm())
    const statusSelect = (await screen.findByRole('combobox', {
      name: 'Status'
    })) as HTMLSelectElement
    expect(fieldOf(view, 'due_on').style.display).toBe('none')

    fireEvent.change(statusSelect, { target: { value: 'scheduled' } })
    expect(fieldOf(view, 'due_on').style.display).toBe('')

    fireEvent.change(statusSelect, { target: { value: 'done' } })
    expect(fieldOf(view, 'due_on').style.display).toBe('none')
  })

  it('offers a long list of options as a search, and keeps the one picked', async () => {
    const { view, screen } = await render('new-model-app', taskForm())
    const search = (await screen.findByPlaceholderText('Search project…')) as HTMLInputElement
    const options = () =>
      [...fieldOf(view, 'project_id').querySelectorAll('.mr-srselect__option')].map(
        (option) => option.textContent
      )

    fireEvent.click(search)
    expect(options()).toHaveLength(12)

    fireEvent.input(search, { target: { value: 'project 1' } })
    expect(options()).toEqual(['Project 1', 'Project 10', 'Project 11', 'Project 12'])

    fireEvent.input(search, { target: { value: 'nothing like it' } })
    expect(fieldOf(view, 'project_id').querySelector('.mr-srselect__empty')!.textContent).toBe(
      'No matches'
    )

    fireEvent.input(search, { target: { value: 'project 11' } })
    fireEvent.mouseDown(fieldOf(view, 'project_id').querySelector('.mr-srselect__option')!)
    expect(search.value).toBe('Project 11')
    expect((view.document.getElementById('project_id') as HTMLInputElement).value).toBe('11')
  })
})

describe('submitting a form with every kind of field', () => {
  async function filled(payload: FormPayload, callTool: CallTool) {
    const opened = await render('new-model-app', payload, callTool)
    const { view, screen } = opened
    fireEvent.input(await screen.findByRole('textbox', { name: /Title/ }), {
      target: { value: 'Book the venue' }
    })
    fireEvent.change(screen.getByRole('combobox', { name: 'Status' }), {
      target: { value: 'scheduled' }
    })
    fireEvent.input(view.document.getElementById('due_on')!, { target: { value: '2027-03-01' } })
    fireEvent.click(screen.getByPlaceholderText('Search project…'))
    fireEvent.mouseDown(fieldOf(view, 'project_id').querySelector('.mr-srselect__option')!)
    fireEvent.click(within(fieldOf(view, 'tag_ids')).getByRole('checkbox', { name: 'Home' }))
    fireEvent.click(within(fieldOf(view, 'channels')).getByRole('checkbox', { name: 'Email' }))
    fireEvent.click(screen.getByRole('checkbox', { name: /Pinned/ }))
    return opened
  }

  it('a create sends each field as its type reads it, with the values the server prefilled', async () => {
    const { view, screen } = await filled(
      taskForm({ hiddenValues: { project_scope: 'inbox' } }),
      async () => jsonResult({ id: '9' })
    )

    fireEvent.click(screen.getByRole('button', { name: /Done/ }))

    expect(await view.waitForToolCall('create_model')).toEqual({
      name: 'create_model',
      arguments: {
        model: 'task',
        attributes: {
          project_scope: 'inbox',
          title: 'Book the venue',
          estimate: 2,
          status: 'scheduled',
          due_on: '2027-03-01',
          project_id: 1,
          tag_ids: [2],
          channels: ['email'],
          pinned: true
        }
      }
    })
    await waitFor(() => expect(status(view)).toBe('Task created'), {
      container: view.document.body
    })
  })

  it('a field the server refuses says why beside it, and the status bar gives the message', async () => {
    const refusal = {
      error: {
        message: 'Validation failed',
        errors: { title: ['has already been taken', 'is too long'], status: 'is not allowed' }
      }
    }
    const { view, screen } = await filled(taskForm(), async () => failure(refusal))
    const done = screen.getByRole('button', { name: /Done/ }) as HTMLButtonElement
    const fieldErrors = () =>
      [...view.document.querySelectorAll('.mr-field--error')].map((container) => [
        (container as HTMLElement).dataset.field,
        container.querySelector('.mr-field__err')!.textContent
      ])

    fireEvent.click(done)

    expect((await screen.findByRole('alert')).textContent).toBe('Validation failed')
    expect(fieldErrors()).toEqual([
      ['title', 'has already been taken; is too long'],
      ['status', 'is not allowed']
    ])

    // A second refusal replaces the first: no field carries two messages.
    await waitFor(() => expect(done.disabled).toBe(false), { container: view.document.body })
    fireEvent.click(done)
    await waitFor(
      () => expect(view.toolCalls.filter((call) => call.name === 'create_model')).toHaveLength(2),
      { container: view.document.body }
    )
    await waitFor(() => expect(done.disabled).toBe(false), { container: view.document.body })
    expect(view.document.querySelectorAll('.mr-field__err')).toHaveLength(2)
  })

  it('a form that stages its data for review hands the model what the tool answered', async () => {
    const { view, screen } = await filled(taskForm({ submitMode: 'collect' }), async () =>
      jsonResult({ staged: true, model: 'task' })
    )

    fireEvent.click(screen.getByRole('button', { name: /Done/ }))

    const call = await view.waitForToolCall('collect_form_data')
    expect(call.arguments).toMatchObject({
      model: 'task',
      mode: 'create',
      fields: { title: 'Book the venue', tag_ids: [2], pinned: true }
    })
    await waitFor(() => expect(status(view)).toBe('Task form data collected — ready for review'), {
      container: view.document.body
    })
    expect(view.modelContext).toEqual([JSON.stringify({ staged: true, model: 'task' })])
  })

  it('a form whose staging fails shows the failure and hands the model nothing', async () => {
    const { view, screen } = await filled(taskForm({ submitMode: 'collect' }), async () =>
      failure('The form store is full')
    )

    fireEvent.click(screen.getByRole('button', { name: /Done/ }))

    expect((await screen.findByRole('alert')).textContent).toBe('The form store is full')
    expect(view.modelContext).toEqual([])
  })
})

/**
 * What a form shows for each text a failed submit can carry. A form that
 * sends its record itself (`create_model`, `update_model`) reads the text
 * for the fields it names and a message; a form that stages its data
 * (`collect_form_data`) shows what every view's status bar shows.
 *
 * The form's reading is the one it has always had: a top-level `message`
 * first, then `error`, then the text. Three kinds of row differ from it,
 * each where the form showed something no one could read: an `error` that is
 * text beside per-field `errors` (it said "Submission failed"); a `message`
 * or `error` that is an object, or a list of anything but strings (it printed
 * `[object Object]`, the list's items or an empty bar: now an `error`
 * object's own `message`, or the text, or "Submission failed" beside
 * fields); and a text that is one JSON string (it showed the quotes and
 * escapes of the encoding). A list of strings is a message, shown with its
 * items joined by commas, as it always was.
 */
describe('what a form shows when its submit fails', () => {
  const TITLE = { title: 'bad' }
  /** [the failed result's text, what a sending form shows, the fields it marks, what a staging form shows] */
  const TEXTS: [string | undefined, string, Record<string, string>, string][] = [
    [undefined, 'Submission failed', {}, 'The tool call failed'],
    [
      'Title has already been taken',
      'Title has already been taken',
      {},
      'Title has already been taken'
    ],
    ['{"error":"The task is archived"}', 'The task is archived', {}, 'The task is archived'],
    ['{"message":"The project is full"}', 'The project is full', {}, 'The project is full'],
    [
      '{"message":"Top message","error":"The task is archived"}',
      'Top message',
      {},
      'The task is archived'
    ],
    [
      '{"error":{"message":"Estimate is out of range"}}',
      'Estimate is out of range',
      {},
      'Estimate is out of range'
    ],
    [
      '{"message":"Top message","error":{"message":"Inner message"}}',
      'Top message',
      {},
      'Inner message'
    ],
    [
      '{"message":"Top message","error":{"code":1}}',
      'Top message',
      {},
      '{"message":"Top message","error":{"code":1}}'
    ],
    ['{"error":{"code":1}}', '{"error":{"code":1}}', {}, '{"error":{"code":1}}'],
    ['{"error":[1,2]}', '{"error":[1,2]}', {}, '{"error":[1,2]}'],
    [
      '{"message":["Title is taken","Estimate is out of range"]}',
      'Title is taken,Estimate is out of range',
      {},
      '{"message":["Title is taken","Estimate is out of range"]}'
    ],
    [
      '{"message":["Title is taken","Estimate is out of range"],"errors":{"title":"bad"}}',
      'Title is taken,Estimate is out of range',
      TITLE,
      '{"message":["Title is taken","Estimate is out of range"],"errors":{"title":"bad"}}'
    ],
    [
      '{"error":["Title is taken","Estimate is out of range"]}',
      'Title is taken,Estimate is out of range',
      {},
      '{"error":["Title is taken","Estimate is out of range"]}'
    ],
    ['{"message":[1,2]}', '{"message":[1,2]}', {}, '{"message":[1,2]}'],
    [
      '{"message":[1,2],"errors":{"title":"bad"}}',
      'Submission failed',
      TITLE,
      '{"message":[1,2],"errors":{"title":"bad"}}'
    ],
    [
      '{"message":[],"errors":{"title":"bad"}}',
      'Submission failed',
      TITLE,
      '{"message":[],"errors":{"title":"bad"}}'
    ],
    [
      '{"message":{"detail":"x"},"error":"The task is archived"}',
      'The task is archived',
      {},
      'The task is archived'
    ],
    ['{"error":42}', '42', {}, '{"error":42}'],
    ['{"message":42}', '42', {}, '{"message":42}'],
    [
      '{"errors":{"title":["can\'t be blank","is too short"],"notes":"is not allowed"}}',
      'Submission failed',
      { title: "can't be blank; is too short", notes: 'is not allowed' },
      '{"errors":{"title":["can\'t be blank","is too short"],"notes":"is not allowed"}}'
    ],
    ['{"errors":{}}', 'Submission failed', {}, '{"errors":{}}'],
    ['{"errors":"bad"}', '{"errors":"bad"}', {}, '{"errors":"bad"}'],
    [
      '{"errors":{"missing":"is not a field of this form"}}',
      'Submission failed',
      {},
      '{"errors":{"missing":"is not a field of this form"}}'
    ],
    ['{"message":"Top message","errors":{"title":"bad"}}', 'Top message', TITLE, 'Top message'],
    [
      '{"message":42,"errors":{"title":"bad"}}',
      '42',
      TITLE,
      '{"message":42,"errors":{"title":"bad"}}'
    ],
    [
      '{"error":"Validation failed","errors":{"title":"bad"}}',
      'Validation failed',
      TITLE,
      'Validation failed'
    ],
    [
      '{"error":{"message":"Validation failed","errors":{"title":"bad"}}}',
      'Validation failed',
      TITLE,
      'Validation failed'
    ],
    [
      '{"error":{"errors":{"title":"bad"}}}',
      'Submission failed',
      TITLE,
      '{"error":{"errors":{"title":"bad"}}}'
    ],
    [
      '{"message":"Top message","error":{"errors":{"title":"bad"}}}',
      'Top message',
      TITLE,
      '{"message":"Top message","error":{"errors":{"title":"bad"}}}'
    ],
    [
      '{"message":"Top message","error":{"message":"Inner message","errors":{"title":"bad"}}}',
      'Top message',
      TITLE,
      'Inner message'
    ],
    [
      '{"errors":{"title":"bad"},"error":{"errors":{"notes":"nested"}}}',
      'Submission failed',
      TITLE,
      '{"errors":{"title":"bad"},"error":{"errors":{"notes":"nested"}}}'
    ],
    ['"Title can\\u0027t be blank"', "Title can't be blank", {}, "Title can't be blank"],
    ['null', 'null', {}, 'null'],
    ['42', '42', {}, '42'],
    ['[1,2]', '[1,2]', {}, '[1,2]'],
    ['{}', '{}', {}, '{}']
  ]

  const FORMS = [
    { app: 'new-model-app', mode: 'create', tool: 'create_model' },
    { app: 'edit-model-app', mode: 'update', tool: 'update_model' }
  ] as const

  async function submitRefused(
    form: (typeof FORMS)[number],
    submitMode: 'direct' | 'collect',
    text: string | undefined
  ) {
    const payload = taskForm({
      mode: form.mode,
      submitMode,
      ...(form.mode === 'update' && { recordId: '5', defaults: { title: 'Write the guide' } })
    })
    payload.schema = {
      ...payload.schema,
      fields: [field('title', 'text', { required: true }), field('notes', 'textarea')]
    }
    const { view, screen } = await render(form.app, payload, async () => ({
      isError: true,
      content: text === undefined ? [] : [{ type: 'text', text }]
    }))
    fireEvent.input(await screen.findByRole('textbox', { name: /Title/ }), {
      target: { value: 'Book the venue' }
    })
    const done = screen.getByRole('button', { name: /Done/ }) as HTMLButtonElement
    await waitFor(() => expect(done.disabled).toBe(false), { container: view.document.body })

    fireEvent.click(done)

    await view.waitForToolCall(submitMode === 'collect' ? 'collect_form_data' : form.tool)
    const alert = await screen.findByRole('alert')
    const marked = Object.fromEntries(
      [...view.document.querySelectorAll<HTMLElement>('.mr-field--error')].map((container) => [
        container.dataset.field,
        container.querySelector('.mr-field__err')!.textContent
      ])
    )
    return { shown: alert.textContent, marked }
  }

  describe.each(FORMS)('$app', (form) => {
    it.each(TEXTS)('sending its record, for the text %j', async (text, shown, marked) => {
      expect(await submitRefused(form, 'direct', text)).toEqual({ shown, marked })
    })

    it.each(TEXTS)('staging its data, for the text %j', async (text, _shown, _marked, staged) => {
      expect(await submitRefused(form, 'collect', text)).toEqual({ shown: staged, marked: {} })
    })
  })
})

describe('editing a record with every kind of field', () => {
  const stored = {
    title: 'Write the guide',
    status: 'done',
    project_id: 7,
    tag_ids: [1, 2],
    channels: ['chat'],
    pinned: true,
    estimate: null
  }

  async function openEdit(callTool: CallTool = async () => jsonResult({ id: '5' })) {
    const payload = taskForm({ mode: 'update', recordId: '5', defaults: stored })
    payload.schema = { ...payload.schema, title: 'Edit Task' }
    const opened = await render('edit-model-app', payload, callTool)
    await opened.screen.findByRole('heading', { name: 'Edit Task' })
    return opened
  }

  it('opens with what the record stores in every control', async () => {
    const { view, screen } = await openEdit()
    const checked = (name: string) =>
      [...fieldOf(view, name).querySelectorAll<HTMLInputElement>('input:checked')].map(
        (box) => box.value
      )

    expect((screen.getByRole('textbox', { name: /Title/ }) as HTMLInputElement).value).toBe(
      'Write the guide'
    )
    expect((screen.getByRole('combobox', { name: 'Status' }) as HTMLSelectElement).value).toBe(
      'done'
    )
    expect((view.document.getElementById('project_id') as HTMLInputElement).value).toBe('7')
    expect(checked('tag_ids')).toEqual(['1', '2'])
    expect(checked('channels')).toEqual(['chat'])
    expect((screen.getByRole('checkbox', { name: /Pinned/ }) as HTMLInputElement).checked).toBe(
      true
    )
    // Stored empty: empty, not the model's default.
    expect((screen.getByRole('spinbutton', { name: 'Estimate' }) as HTMLInputElement).value).toBe(
      ''
    )
  })

  it('saves only what changed, an emptied list as empty', async () => {
    const { view, screen } = await openEdit()

    fireEvent.click(within(fieldOf(view, 'tag_ids')).getByRole('checkbox', { name: 'Urgent' }))
    fireEvent.click(within(fieldOf(view, 'channels')).getByRole('checkbox', { name: 'Chat' }))
    fireEvent.click(screen.getByRole('button', { name: /Done/ }))

    expect(await view.waitForToolCall('update_model')).toEqual({
      name: 'update_model',
      arguments: { model: 'task', record_id: '5', attributes: { tag_ids: [2], channels: [] } }
    })
  })

  it('fills in the values a later result or the tool input carries', async () => {
    const { view, screen } = await openEdit()
    const title = screen.getByRole('textbox', { name: /Title/ }) as HTMLInputElement

    await view.sendToolResult(jsonResult({ defaults: { title: 'Write the tutorial' } }))
    await waitFor(() => expect(title.value).toBe('Write the tutorial'), {
      container: view.document.body
    })

    await view.sendToolInput({ notes: 'Asked for by the docs team' })
    await waitFor(
      () =>
        expect((view.document.getElementById('notes') as HTMLTextAreaElement).value).toBe(
          'Asked for by the docs team'
        ),
      { container: view.document.body }
    )
  })
})

describe('showing several records', () => {
  const schema: ShowPayload['schema'] = {
    model: 'book',
    title: 'Book',
    endpoint: '/books',
    fields: [
      { name: 'title', label: 'Title', type: 'string' },
      { name: 'notes', label: 'Notes', type: 'text' },
      { name: 'archived', label: 'Archived', type: 'boolean' },
      { name: 'isbn', label: 'ISBN', type: 'string' }
    ]
  }

  it('heads each card with its record, and says which records could not be read', async () => {
    const payload: ShowPayload = {
      schema,
      records: [
        { data: { id: 1, title: 'Dune', notes: 'Reread in spring', archived: false } },
        { id: '2', error: 'No book found with id "2"' },
        { data: { id: 3, name: 'Untitled manuscript', isbn: '9780441172719' } },
        { data: { id: 4, isbn: '9780441013593' } },
        { data: { id: 5 } },
        {}
      ],
      cappedMessage: 'Showing 5 of 9 records'
    }
    const { view, screen } = await render('show-model-app', payload)

    expect(await screen.findByRole('heading', { name: 'Books Details' })).toBeTruthy()
    const texts = (selector: string) =>
      [...view.document.querySelectorAll(selector)].map((element) => element.textContent)
    expect(texts('.mr-cap')).toEqual(['Showing 5 of 9 records'])
    expect(texts('.mr-errline')).toEqual(['Record #2: No book found with id "2"'])
    expect(texts('.mr-recordhd')).toEqual(['Dune', 'Untitled manuscript', '9780441013593', '#5'])
    // The long text spans the card; a false boolean is shown, an absent field is not.
    expect(texts('.mr-detail-row.wide .mr-detail-label')).toEqual(['Notes'])
    const firstCard = view.document.querySelector('.mr-detail')!
    expect(
      [...firstCard.querySelectorAll('.mr-detail-label')].map((label) => label.textContent)
    ).toEqual(['Title', 'Notes', 'Archived'])
    expect(texts('.mr-empty')).toEqual(['No data available'])
  })

  it('says so when there is no record to show', async () => {
    const { view, screen } = await render('show-model-app', { schema, records: [] })

    expect(await screen.findByRole('heading', { name: 'Book Detail' })).toBeTruthy()
    expect(view.document.querySelector('.mr-empty')!.textContent).toBe('No records found')
  })
})

describe('picking across a group of models', () => {
  const group: PickPayload = {
    group: 'library',
    groupLabel: 'the library',
    typeToModel: { Novel: 'book' },
    limit: 5,
    query: 'her',
    results: [
      { id: 1, display: 'Dune', entityType: 'Novel' },
      { id: 7, display: 'Frank Herbert', entityType: 'author', born: 1920 }
    ]
  }

  it('shows what each result is, and stores one selection per model', async () => {
    const stored: Array<Record<string, unknown>> = []
    const { view, screen } = await render('pick-model-app', group, async (call) => {
      stored.push(call.arguments)
      return jsonResult({
        selection: { selectionId: `sel-${stored.length}`, model: call.arguments.model }
      })
    })

    expect(await screen.findByRole('heading', { name: 'Search the library' })).toBeTruthy()
    expect(view.document.getElementById('subtitle')!.textContent).toBe(
      'Search across all entity types'
    )
    expect((screen.getByRole('textbox') as HTMLInputElement).value).toBe('her')
    const rows = [...view.document.querySelectorAll('.mr-result')]
    expect(rows.map((row) => row.querySelector('.mr-badge')!.textContent)).toEqual([
      'Novel',
      'Author'
    ])
    expect(rows.map((row) => row.querySelector('.rmark')!.textContent)).toEqual(['NO', 'AU'])
    expect(rows[1]!.querySelector('.rmeta')!.textContent).toBe('Born: 1920')

    // A click on the row selects it, as a click on its checkbox does.
    fireEvent.click(rows[0]!)
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select Frank Herbert' }))
    expect(view.document.getElementById('selection-count')!.textContent).toBe('2 selected')
    fireEvent.click(screen.getByRole('button', { name: /Send selection/ }))

    await waitFor(() => expect(stored).toHaveLength(2), { container: view.document.body })
    expect(stored).toEqual([
      { model: 'book', mode: 'ids', ids: ['1'], total: 1 },
      { model: 'author', mode: 'ids', ids: ['7'], total: 1 }
    ])
  })

  it('a search within the group asks for the group, and an emptied search asks for nothing', async () => {
    const { view, screen } = await render('pick-model-app', group, async () =>
      jsonResult({
        group: 'library',
        results: [{ id: 9, display: 'Hyperion', entityType: 'Novel' }]
      })
    )
    const search = (await screen.findByRole('textbox')) as HTMLInputElement

    fireEvent.input(search, { target: { value: 'hyp' } })
    const call = await view.waitForToolCall('pick_model_app')
    expect(call.arguments).toEqual({ query: 'hyp', limit: 5, group: 'library' })
    expect(await screen.findByRole('checkbox', { name: 'Select Hyperion' })).toBeTruthy()

    fireEvent.input(search, { target: { value: '' } })
    expect(view.document.querySelector('.mr-empty')!.textContent).toBe('Type to search for records')
    expect(view.toolCalls).toHaveLength(1)
  })

  it('a search that fails says why and keeps the results it had', async () => {
    const { view, screen } = await render('pick-model-app', group, async () =>
      failure('The search index is rebuilding')
    )

    fireEvent.input(await screen.findByRole('textbox'), { target: { value: 'hyp' } })

    expect((await screen.findByRole('alert')).textContent).toBe('The search index is rebuilding')
    expect(view.document.querySelectorAll('.mr-result')).toHaveLength(2)
  })

  it('a result that names neither a model nor a group says there is nothing to search', async () => {
    const { screen } = await render('pick-model-app', { results: [] })

    expect((await screen.findByRole('alert')).textContent).toBe(
      'The tool returned nothing to search'
    )
  })
})

describe('the result list the two pickers share', () => {
  const dune = { id: 2, display: 'Dune', entityType: 'Novel', published: 1965 }
  const PICKERS: [string, object][] = [
    [
      'pick-model-app',
      { model: 'book', searchFields: ['title'], results: [dune], query: 'du', limit: 5 }
    ],
    ['multi-pick-model-app', { model: 'book', records: [dune], total: 1 }]
  ]

  it.each(PICKERS)(
    '%s shows the count and the send button while a result is selected, and hides both when none is',
    async (app, payload) => {
      const { view, screen } = await render(app, payload)
      const box = await screen.findByRole('checkbox', { name: 'Select Dune' })
      const shown = () => ({
        count: view.document.getElementById('selection-info')!.style.display,
        send: view.document.getElementById('btn-send-selection')!.style.visibility
      })
      expect(shown()).toEqual({ count: 'none', send: 'hidden' })

      fireEvent.click(box)
      expect(shown()).toEqual({ count: 'inline', send: 'visible' })
      expect(view.document.getElementById('selection-count')!.textContent).toBe('1 selected')

      fireEvent.click(box)
      expect(shown()).toEqual({ count: 'none', send: 'hidden' })
    }
  )

  it('the multi-picker lists every field a record carries beside its name, an entity type among them', async () => {
    const { view, screen } = await render('multi-pick-model-app', PICKERS[1]![1])
    await screen.findByRole('checkbox', { name: 'Select Dune' })
    const row = view.document.querySelector('.mr-result')!

    // Only the picker, whose search may cross models, shows the type as a badge and seeds the avatar from it.
    expect(row.querySelector('.rmeta')!.textContent).toBe('EntityType: Novel · Published: 1965')
    expect(row.querySelector('.mr-badge')).toBeNull()
    expect(row.querySelector('.rmark')!.textContent).toBe('DU')
  })

  it("the picker shows a result's entity type as its badge and its avatar, and lists the other fields", async () => {
    const { view, screen } = await render('pick-model-app', PICKERS[0]![1])
    await screen.findByRole('checkbox', { name: 'Select Dune' })
    const row = view.document.querySelector('.mr-result')!

    expect(row.querySelector('.rmeta')!.textContent).toBe('Published: 1965')
    expect(row.querySelector('.mr-badge')!.textContent).toBe('Novel')
    expect(row.querySelector('.rmark')!.textContent).toBe('NO')
  })
})

describe('a workflow panel whose result states only what its schema requires', () => {
  it('lists a workflow that has a name and a title, and no tags or description, under Other', async () => {
    const { view, screen } = await render('workflow-panel-app', {
      workflows: [
        { name: 'triage_inbox', title: 'Triage the inbox' },
        {
          name: 'plan_week',
          title: 'Plan the week',
          description: 'Pick the tasks',
          tags: ['planning']
        }
      ]
    })

    const card = await screen.findByRole('button', { name: 'Triage the inbox run workflow →' })

    expect(card.closest('.mr-wf-group')!.querySelector('.lbl')!.textContent).toBe('Other')
    expect(card.closest('.mr-wf-card')!.querySelector('.mr-wf-desc')!.textContent).toBe('')
    expect(card.closest('.mr-wf-card')!.querySelector('.mr-wf-tags')).toBeNull()
    expect(view.document.querySelectorAll('.mr-wf-card')).toHaveLength(2)
  })
})

/**
 * What a view does with a result that lacks a key the tool always sends.
 * It is not a path the framework's server takes; it is stated here so that
 * the view's types need not assert the key is there. Where a view cannot go
 * on without the key (a selection that names no model, a form submitted
 * before its schema arrived), it throws from its listener, which the Apps
 * client reports to the console; happy-dom cannot hold that, since its
 * console fails on the report.
 */
describe('a result that lacks what its tool always sends', () => {
  it('a group result with no entity type is stored under no model', async () => {
    const stored: Array<Record<string, unknown>> = []
    const { view, screen } = await render(
      'pick-model-app',
      {
        group: 'library',
        typeToModel: { Novel: 'book' },
        limit: 5,
        query: 'du',
        results: [{ id: 3, display: 'Dune Messiah' }]
      },
      async (call) => {
        stored.push(call.arguments)
        return failure('model is required')
      }
    )

    fireEvent.click(await screen.findByRole('checkbox', { name: 'Select Dune Messiah' }))
    fireEvent.click(screen.getByRole('button', { name: /Send selection/ }))

    expect((await screen.findByRole('alert')).textContent).toBe('model is required')
    expect(stored).toEqual([{ mode: 'ids', ids: ['3'], total: 1 }])
    expect(view.modelContext).toEqual([])
  })
})
