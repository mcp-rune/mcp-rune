# 0022. Serve MCP Apps by what the host declares, and have every view declare what it loads

- Status: Accepted
- Date: 2026-12-10
- Related: epic #410, epic #407, [ADR-0010](0010-server-authoritative-kinds-declarative-iframes.md), [ADR-0011](0011-search-config-is-registry-level.md), [ADR-0020](0020-one-seam-around-the-mcp-sdk.md), [ADR-0021](0021-transport.md)

## Context

The MCP Apps extension has one dated revision, 2026-01-26; everything since is in its draft. `@modelcontextprotocol/ext-apps` 2.x types the draft, not the dated revision.

The dated revision has a host advertise Apps support in its client capabilities, under `extensions["io.modelcontextprotocol/ui"]` with `mimeTypes` including `text/html;profile=mcp-app`. It says a server should check those capabilities before registering tools that need a view, and should give every such tool a text fallback; a host that supports Apps hides a tool whose visibility lacks `model`, and one that does not lists it. A view's `resources/read` content item carries `_meta.ui`: its content security policy (`connectDomains`, `resourceDomains`, `frameDomains`, `baseUriDomains`), the permissions it asks for, a dedicated origin (`domain`, whose format each host sets) and a border preference. A host must not allow an origin the policy does not declare; without a policy it applies a default with no `font-src` and `connect-src 'none'`.

Claude (web, desktop, mobile), ChatGPT and VS Code render views, read `_meta.ui` from the content item and enforce the declared policy; VS Code's `font-src` is `'self'` plus `resourceDomains`, so neither a third-party nor a `data:` font loads there. Claude Code, a terminal, publishes no rendering of views.

The framework checked nothing. Every app tool answered as if its view were on screen: its summary told the model the user could see the records and must not repeat them, and marked the payload `transient`, so in a host without views the user saw nothing, the model was told not to say it, and a harness honouring the marking could drop the only copy. App-only tools, the pickers and the forms were listed to every host. No app declared a policy, and every view linked its font from Google Fonts, which the default policy and VS Code block.

The dated revision has the host pass its theme and a fixed set of style variables (`--color-background-*`, `--color-text-*`, `--color-border-*`, `--color-ring-*`, fonts, weights, text sizes, radii, border width, shadows), any subset of them, and asks a view to fall back for each one it uses. It says nothing of accessibility; Claude's design guidelines ask for WCAG AA, keyboard navigation and text alternatives. The views wrote the host's variables on the root and read none of them, so a view in a dark host took the framework's dark palette, not the host's; a record opened on a mouse click only; several controls had no accessible name; and a new page of results replaced the rows silently. Each view carries its own copy of the Apps runtime and its schema library, most of its size, and nothing noticed a bundle grow.

No record owned the apps as a theme: ADR 0010 owns how kinds reach the iframe, ADR 0011 the data access the apps share with the tools, ADR 0020 the browser-side seam. This record is the apps', and later apps decisions amend it.

## Decision

**The seam reads the Apps extension from the capabilities a request declares, and the builder is told whether the host renders views.** `ClientIdentity.rendersViews` is `true` when the capabilities include the extension with the app MIME type, `false` when capabilities were declared without it, and absent when none were seen. A 2026-07-28 request declares them in its envelope over either transport; over stdio, the `initialize` that opens a 2025-11-25 connection declares them for the connection. A 2025-11-25 request over the stateless HTTP endpoint carries none, since its `initialize` was another request served by another server (ADR 0021), so its host's support is unknown. `createServer` hands `client.rendersViews` to the `AppRegistry`; a factory that forwards no `client` is served as unknown.

**What each case gets.**

- Known to render: every app tool, the view, and the result that says the user can see the records, with the payload marked `transient`.
- Known not to render: no tool whose visibility lacks `model`, and no app that exists only to collect input in a view, which its definition marks `listedWithoutViews: false`: the pickers, the forms and the workflow panel, whose outcome the data tools (`find_records`, `create_model`, `update_model`) and `suggest_workflow` reach. A result tells the model to present the records it carries, and nothing is marked `transient`.
- Unknown: every tool listed and the view linked, and a result that says the records may not have been shown, so the model gives the count and the ids, neither repeating every field nor claiming the user sees them; nothing is marked `transient`.

Every app handler's context carries `rendersViews`, so a deployer's app words its result the same way.

**A view declares its policy.** `AppDefinition.ui` (`AppResourcePolicy`) declares the CSP domains, permissions, border preference and dedicated origin, typed after the dated revision's `UIResourceMeta`, and the registry serves it as `_meta.ui` on the `resources/read` content item, the dated revision's place and the one every host reads. `domain` is passed through as given: Claude wants a hash of the server URL under its own domain and ChatGPT the app's own domain, so one value cannot serve both and the framework does not derive one. The bundled views load nothing from the network, so each declares no CSP domains and `prefersBorder: true`, since hosts' defaults differ. A guard over the built bundles fails when a view loads from an origin its declared policy does not cover.

**Fonts are inherited, not loaded.** A view's `--font-sans` and `--font-mono` fall back to the platform's system stacks; a host that passes its own variables sets them on the root, so its font wins.

**A view takes the host's theme; the deployer, then the host, then the framework's palette.** Every token in `shared/base.css` reads one host variable, with the framework's value for the theme on the root as its fallback: colours, borders, the focus ring, radii, border width, the shadow, weights and the body and title sizes. The view stylesheets read only the tokens. The host passes no accent, so the accent and its shades are the framework's. The token blocks sit in `:where()`, so a deployer's `themeOverrides`, written to `:root` after the stylesheet, win over the host's variables and the palette in either theme. A host that changes its theme re-colours an open view through `ui/notifications/host-context-changed`.

**Accessibility targets WCAG 2.2 AA**, the level Claude's guidelines require, since the specification sets none. Every control has an accessible name; every record and workflow opens from a native button, reachable by keyboard; every focused control shows an outline in the host's ring colour; each list view announces what it shows after a page, a refresh or a filter through one polite live region; a control that opens a popover reports whether it is open, and the popover closes on Escape and hands focus back to it. Every text colour in the framework's light and dark palettes meets 4.5:1 on every background and tint it is drawn on, so a host that passes no colours still gets AA; the accent fills its button with a darker shade than the accent text, since no one violet reaches 4.5:1 both under white text and on the dark background. A test computes the contrast of every such pair from `shared/base.css`.

**Each bundle stays within 275 kB.** A view is its own document under a policy that loads nothing from elsewhere, so each bundle carries its own copy of the Apps runtime and its schema library. Measured on `@modelcontextprotocol/ext-apps` 2.0.4 after `npm ci`, the bundles are 228-252 kB (the find view the largest, at 251.6 kB); the budget is the largest rounded up to the next 25 kB, and a test over the built bundles fails when one exceeds it. Raise it only with a new measurement recorded here.

**Draft features stay out until a dated revision includes them.** Each, when it reopens, is done in the browser-side seam (`apps-client.js`) and `AppDefinition`:

- Tools provided by the view (`appCapabilities.tools`): reopen when a dated revision includes them and a view has state the model should change.
- File download (`ui/download-file`): reopen when a dated revision includes it and a view offers an export.
- The view's teardown request (`ui/notifications/request-teardown`): reopen when a dated revision includes it and a view has a "Done" that should close it.
- View metadata on the `resources/list` entry: reopen when a dated revision includes it; the content item, which hosts read today, stays the source.
- Sampling from the view (`sampling/createMessage`): reopen when a dated revision includes it and a view needs a completion without a chat turn.

## Options considered

- **Register text-only tool variants for a host without views** (the specification allows different variants per host): rejected. The data tools already are the text variants of the pickers and forms, and an app's own result can say what is true, so a second set of tools would duplicate both.
- **Treat an unknown host as one that renders views**, as before: rejected. Most 2025-11-25 hosts over HTTP, VS Code among them, do render, but a result that claims a view the user never saw misleads the model, while one that says the records may not have been shown is true in both cases.
- **Treat an unknown host as one that does not render**: rejected. It would hide the pickers and forms from VS Code over HTTP, which renders them.
- **Bundle the font into each view**: rejected. The default policy has no `font-src` and VS Code's allows no `data:` font, so a bundled font is blocked where it would matter.
- **Declare Google Fonts in each view's policy**: rejected. It is a request per view to a third party for a typeface the host already sets.
- **Put `_meta.ui` on the `resources/list` entry as well**: deferred with the draft features above.
- **One `light-dark()` declaration per token**: not used. The light and dark blocks give the same result under the `data-theme` and `color-scheme` that `applyDocumentTheme` sets, and the test DOM evaluates them, while it does not evaluate `light-dark()`.
- **Load the Apps runtime once, from a CDN, for every view**: rejected. It is an origin every view must declare, and a request per view to a third party that a host may block.

## Consequences

- A host that declares the extension sees today's views and wording; a host that declares capabilities without it gets text and a shorter tool list; a 2025-11-25 host over HTTP gets every tool and a result true whether or not it rendered the view.
- A deployer's app with a view that collects input sets `listedWithoutViews: false`, and one that loads anything from the network declares it in `ui.csp`, or the host blocks it.
- A view keeps the platform's font wherever the host passes none.
- A view looks like its host; a deployer's override of a token replaces the host's value as well as the framework's.
- A deployer's view meets the same target only if it follows the same rules; the bundled views' tests state them.
- **Reopen the unknown case** when the framework serves 2025-11-25 over HTTP with a session again (ADR 0021), which would carry the `initialize` capabilities to later requests.
