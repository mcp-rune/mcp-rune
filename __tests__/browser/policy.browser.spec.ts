/**
 * The policy each view declares, enforced by a browser rather than matched by
 * a pattern. A host serves a view in a sandboxed iframe on an origin of its
 * own, under a `Content-Security-Policy` built from the `_meta.ui` the view's
 * resource declares, and the browser blocks every origin the policy does not
 * name. The happy-dom suite reads the bundles for the origins they load from
 * (`the policy each view declares`); this proves what a browser does with them.
 */

import { appsWithViews, bundleHtml } from '../lib/mcp/apps/views/view-harness.js'
import { ZOD_EVAL_PROBE } from './harness/findings.js'
import { viewPolicy } from './harness/host-site.js'
import { type AppView, expect, HOST_ORIGIN, SANDBOX_ORIGIN, test } from './harness/index.js'
import { EVERY_VIEW, EVERY_VIEW_APPS } from './harness/views.js'

/** Load an image from `url` in the view's frame: whether the browser let it load. */
async function loads(view: AppView, url: string) {
  const frame = await view.contentFrame()
  return frame.evaluate(
    (src) =>
      new Promise<'loaded' | 'blocked'>((resolve) => {
        const image = new Image()
        image.onload = () => resolve('loaded')
        image.onerror = () => resolve('blocked')
        image.src = src
      }),
    url
  )
}

const PIXEL = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
  'base64'
)

test.describe('every bundled view', () => {
  test.use({ apps: EVERY_VIEW_APPS })

  test('every bundled view runs as a module under the policy it declares, inside a sandbox on its own origin', async ({
    openApp,
    site,
    page,
    harness
  }) => {
    expect(EVERY_VIEW.map((view) => view.bundle).sort()).toEqual(appsWithViews().sort())

    for (const { bundle, tool, args, heading } of EVERY_VIEW) {
      const view = await openApp(tool, args)
      await expect(view.frame.getByRole('heading', { level: 1 })).toHaveText(heading)

      const served = site.views.at(-1)!
      expect(served.uri).toBe(`ui://bookshelf/${bundle}`)
      expect(served.csp).toBe(viewPolicy(served.ui))
      expect(served.csp).toContain("default-src 'none'")

      const iframe = page.locator('#host iframe')
      expect(await iframe.getAttribute('sandbox')).toBe(
        'allow-scripts allow-same-origin allow-forms'
      )
      const frame = await view.contentFrame()
      expect(new URL(frame.url()).origin).toBe(SANDBOX_ORIGIN)
      expect(SANDBOX_ORIGIN).not.toBe(HOST_ORIGIN)
      expect(
        await frame.evaluate(() => {
          try {
            return window.parent.document && 'same origin'
          } catch {
            return 'cross origin'
          }
        })
      ).toBe('cross origin')

      // The bundle is one inline module whose top-level `await` a classic
      // script cannot parse: the heading above is proof it ran as a module.
      expect(await frame.evaluate(() => document.scripts.length)).toBe(1)
      expect(await frame.evaluate(() => document.scripts[0]!.type)).toBe('module')
      expect(bundleHtml(bundle)).toContain('<script type="module"')

      expect(await loads(view, `https://undeclared.mcp-rune.test/${bundle}.png`)).toBe('blocked')
      await harness.expectPolicyViolation(new RegExp(`undeclared\\.mcp-rune\\.test/${bundle}`))

      // Expected failure, owned by axis 3 of #482: the view's Zod probes eval,
      // which its policy blocks (`ZOD_EVAL_PROBE` in harness/findings.ts).
      // Red the day it is fixed: then remove this assertion and the finding.
      await expect
        .poll(() =>
          harness
            .known()
            .some(
              ({ finding, failure }) => finding === ZOD_EVAL_PROBE && failure.frame === frame.url()
            )
        )
        .toBe(true)
    }
  })
})

test.describe('a view that declares an origin', () => {
  const DECLARED = 'https://declared.mcp-rune.test'

  test.use({
    apps: {
      apps: [
        {
          name: 'Policy fixture',
          toolName: 'policy_fixture_app',
          title: 'Policy fixture',
          description: 'A view that declares one origin it loads images from',
          resourceUri: 'ui://bookshelf/policy-fixture',
          visibility: ['model', 'app'],
          ui: { csp: { resourceDomains: [DECLARED] } },
          getHtml: () => bundleHtml('show-model-app'),
          async handleToolCall() {
            return {
              content: [
                {
                  type: 'text',
                  text: JSON.stringify({
                    schema: { model: 'book', title: 'Book Detail', fields: [] },
                    records: []
                  })
                }
              ]
            }
          }
        }
      ]
    },
    assets: {
      [`${DECLARED}/pixel.png`]: { contentType: 'image/png', body: PIXEL },
      ['https://undeclared.mcp-rune.test/pixel.png']: { contentType: 'image/png', body: PIXEL }
    }
  })

  test('a view that loads an origin it did not declare is blocked', async ({
    openApp,
    harness,
    site
  }) => {
    const view = await openApp('policy_fixture_app', {})

    expect(await loads(view, `${DECLARED}/pixel.png`)).toBe('loaded')
    expect(await loads(view, 'https://undeclared.mcp-rune.test/pixel.png')).toBe('blocked')

    const violation = await harness.expectPolicyViolation(/undeclared\.mcp-rune\.test\/pixel\.png/)
    expect(violation.message).toMatch(/^img-src blocked/)
    expect(site.unserved).toEqual([])
  })
})
