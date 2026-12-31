# Illustrations

Polished SVG redraws of the ASCII diagrams in `docs/guides/`. The ASCII stays in the guides for everyone reading them raw, and the public site, [mcp-rune-site](https://github.com/mcp-rune/mcp-rune-site), substitutes the matching `.svg` at build time. Nothing here runs in a reader's browser; everything is precomputed.

## Layout

```
docs/illustrations/
  README.md                 ← this file
  illus.mjs                 ← shared SVG DSL: colours, fonts, primitives
  pages/<slug>.mjs          ← authoring source, one per guide
  svgs/<slug>--<fig>.svg    ← built artifacts the site consumes (committed)
  scripts/
    build-illustrations.mjs ← imports pages/*.mjs, writes svgs/*.svg
    check-illustrations.mjs ← the check below
```

## How a guide picks up its illustration

A guide puts an HTML comment immediately above the ASCII fenced block:

    <!-- illustration: quickstart#fan -->
    ```
    [ ASCII diagram here ]
    ```

The marker is `<slug>#<fig>`, and the site's remark plugin, [`src/lib/remark-illustrations.mjs`](https://github.com/mcp-rune/mcp-rune-site/blob/master/src/lib/remark-illustrations.mjs), resolves it to `svgs/<slug>--<fig>.svg`, inlines that file in a `<figure>`, and drops the ASCII fence from the rendered page. The comment is invisible in every markdown reader, so the guide reads unchanged off-site.

An illustration is an enhancement, so the site never fails over one: a missing svg or a malformed marker renders the ASCII unchanged.

## The check

`npm run illustrations:check` rebuilds every figure into a temporary directory and compares it byte for byte with `svgs/`, so an edited page that was not rebuilt fails. It also fails on an svg that no guide marker names, and on a marker that names no svg. Nothing in a hook or in CI runs it: run it before a pull request that touches a page module or a marker.

## Change or add an illustration

1. Edit or create `pages/<slug>.mjs`, built from the primitives in `illus.mjs`.
2. Run `npm run illustrations:build`, which rewrites `svgs/`, and open the svg in a browser.
3. For a new figure, add `<!-- illustration: <slug>#<fig> -->` above its ASCII fence in the guide.
4. Commit the page, the svg and the guide together.

A page module exports one object per figure, `{ svg, alt }`, built by a named `build<Fig>Figure()` function and exported as `export const <fig> = build<Fig>Figure()`. The export name in camelCase is the `<fig>` of the file name, in kebab-case: `ruleViolation` is `rule-violation`. A figure removed from a guide is removed from its page module, and its svg deleted.

To restyle every figure at once, edit a token in `colors`, or a default in a primitive, in `illus.mjs`, and rebuild.

## Authoring rules

- Draw through the primitives of `illus.mjs`, documented at their definitions, and take every fill and stroke from `colors`: no raw `<svg>` markup, no hex colours, no named fonts. A primitive that is missing is added to `illus.mjs`.
- Give every figure an `alt` text that describes the diagram as for a screen reader.
- Pick the archetype that already exists, because the gallery's coherence is worth more than one page's originality: layered (stacked bands), fan-out (one source, many outputs), funnel (many inputs, fewer outputs), chain (sequential steps), pipeline (a chain with hook points), tree (a hierarchy, through `colorizeTree`), lifecycle (phases of a cycle or session), escalation (tiers with thresholds), mapping (two columns with arrows between them).
- A new archetype only when every existing one has been considered and rejected.
- Descriptive identifiers in new code, and named builder functions rather than immediately invoked ones.
- The ASCII fence in the guide stays: it is the diagram for every reader off the site.
