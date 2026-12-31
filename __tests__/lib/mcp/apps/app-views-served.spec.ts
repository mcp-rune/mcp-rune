/**
 * Each app tool serves its own view
 *
 * A tool names its view as a `ui://` resource in `_meta.ui.resourceUri`, and
 * a host reads that resource to draw the tool's result. A factory takes the
 * resource's name and its bundle from `appView` (`lib/app-view.ts`), and the
 * form factory builds two apps from two views in one file, so the new form
 * can be handed the edit form's bundle with every name still in agreement.
 * The two form bundles are the same script and differ only in their markup:
 * the document title, the heading and the line under it.
 *
 * Here a client lists the tools, reads the resource each of the eight names,
 * and finds the document that view's source declares, by its title.
 *
 * Without it, the new form served as the edit form left every suite green.
 */

import path from 'node:path'

import { configureLogging } from '#src/runtime/logger.js'

import { MODERN_REVISION } from '../../../__fixtures__/oauth-http-server.js'
import { type Connection, connectOverStdio } from '../../../__fixtures__/protocol-client.js'

configureLogging({ level: 'error' })

const STDIO_SERVER = path.resolve(import.meta.dirname, '../../../__fixtures__/app-results-stdio.ts')

/** Each app tool, the view it serves, and the title that view's `ui/index.html` declares. */
const VIEWS = [
  ['find_model_app', 'find-model-app', 'Find Records'],
  ['show_model_app', 'show-model-app', 'Record Detail'],
  ['view_selection_app', 'view-selection-app', 'Current Selection'],
  ['pick_model_app', 'pick-model-app', 'Pick Record'],
  ['multi_pick_model_app', 'multi-pick-model-app', 'Multi-Pick Records'],
  ['new_model_app', 'new-model-app', 'New Record'],
  ['edit_model_app', 'edit-model-app', 'Edit Record'],
  ['workflow_panel_app', 'workflow-panel-app', 'Workflow Panel']
] as const

describe('the view an app tool serves', () => {
  let host: Connection
  let resourceOf: Map<string, string | undefined>

  beforeAll(async () => {
    host = await connectOverStdio(STDIO_SERVER, { revision: MODERN_REVISION, rendersViews: true })
    const { tools } = await host.client.listTools()
    resourceOf = new Map(
      tools.map((tool) => [
        tool.name,
        (tool._meta as { ui?: { resourceUri?: string } } | undefined)?.ui?.resourceUri
      ])
    )
  }, 30000)

  afterAll(async () => {
    await host?.close()
  })

  it.each(VIEWS)('%s serves %s, the document titled %j', async (tool, view, title) => {
    const uri = resourceOf.get(tool)
    expect(uri).toMatch(new RegExp(`^ui://[^/]+/${view}$`))

    const { contents } = await host.client.readResource({ uri: uri! })
    const html = (contents[0] as { text: string }).text

    expect(html.match(/<title>([^<]*)<\/title>/)?.[1]).toBe(title)
  })

  it('the new form and the edit form are two documents', async () => {
    const read = async (tool: string) =>
      (
        (await host.client.readResource({ uri: resourceOf.get(tool)! })).contents[0] as {
          text: string
        }
      ).text
    const [created, edited] = await Promise.all([read('new_model_app'), read('edit_model_app')])

    expect(created).toContain('>Create Record</h1>')
    expect(created).toContain('Fill in the details below')
    expect(edited).toContain('>Edit Record</h1>')
    expect(edited).toContain('Update the details below')
  })
})
