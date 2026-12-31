// pages/summary-strategies.mjs
//
// Authoring source for the summary-strategies guide's illustration: the
// family-split overview, exported as `families`.

import { colors, text, svg } from '../illus.mjs'

function escapeXml(value) {
  return String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

// ---- the family-split overview figure --------------------------------
// Two side-by-side cards: the five field-level strategies on the left,
// the four GraphRAG-aware strategies on the right.
function buildFamiliesFigure() {
  const fieldFamily = ['distribution', 'coverage', 'anomaly', 'temporal', 'entity-extraction']
  const graphFamily = [
    ['relationship-coverage', 'requires: edges'],
    ['concept-touch', 'requires: edges + domain'],
    ['rule-violation', 'requires: domain'],
    ['semantic-cluster', 'requires: embeddings']
  ]

  const altText =
    'Nine summary strategies split into two families: field-level (5) — ' +
    'distribution, coverage, anomaly, temporal, entity-extraction — which ' +
    'run on records only and always run; and GraphRAG-aware (4) — ' +
    'relationship-coverage (requires edges), concept-touch (requires ' +
    'edges and domain), rule-violation (requires domain), semantic-cluster ' +
    '(requires embeddings) — which run only when the dispatcher can load ' +
    'the required auxiliary data.'

  let body = ''

  // ----- Left card: field-level family ------------------------------
  body +=
    `<rect x="28" y="52" width="396" height="268" rx="11" ` +
    `fill="${colors.panel}" stroke="${colors.panelStroke}"></rect>` +
    `<rect x="28" y="52" width="396" height="40" rx="11" ` +
    `fill="${colors.panelHead}"></rect>` +
    `<rect x="28" y="80" width="396" height="12" ` +
    `fill="${colors.panelHead}"></rect>`
  body +=
    `<text x="48" y="78" font-size="13" fill="${colors.blue}">` +
    `Field-level <tspan fill="${colors.inkDim}">(5)</tspan></text>`
  body += text(404, 78, 'records only', {
    size: 11,
    fill: colors.inkDim,
    anchor: 'end'
  })
  // Each row: blue dot + strategy name.
  for (let i = 0; i < fieldFamily.length; i += 1) {
    const rowY = 120 + i * 32
    body +=
      `<circle cx="58" cy="${rowY - 4}" r="3" fill="${colors.blue}"></circle>` +
      `<text x="74" y="${rowY}" font-size="12.5" fill="${colors.ink}">` +
      `${escapeXml(fieldFamily[i])}</text>`
  }
  body +=
    `<line x1="48" y1="290" x2="404" y2="290" stroke="${colors.panelStroke}" ` +
    `stroke-dasharray="2 4"></line>`
  body +=
    `<text x="48" y="310" font-size="10.5" fill="${colors.teal}">` +
    `always runs <tspan fill="${colors.inkDim}">· or simple shape gate</tspan></text>`

  // ----- Right card: GraphRAG-aware family --------------------------
  body +=
    `<rect x="456" y="52" width="396" height="268" rx="11" ` +
    `fill="${colors.panel}" stroke="${colors.panelStroke}"></rect>` +
    `<rect x="456" y="52" width="396" height="40" rx="11" ` +
    `fill="${colors.panelHead}"></rect>` +
    `<rect x="456" y="80" width="396" height="12" ` +
    `fill="${colors.panelHead}"></rect>`
  body +=
    `<text x="476" y="78" font-size="13" fill="${colors.accentSoft}">` +
    `GraphRAG-aware <tspan fill="${colors.inkDim}">(4)</tspan></text>`
  body += text(832, 78, 'records + auxiliary', {
    size: 11,
    fill: colors.inkDim,
    anchor: 'end'
  })
  // Each row: accent dot + strategy name + amber "requires:" subline.
  for (let i = 0; i < graphFamily.length; i += 1) {
    const [name, requires] = graphFamily[i]
    const rowY = 118 + i * 42
    body +=
      `<circle cx="486" cy="${rowY - 4}" r="3" fill="${colors.accentSoft}"></circle>` +
      `<text x="502" y="${rowY}" font-size="12.5" fill="${colors.ink}">` +
      `${escapeXml(name)}</text>` +
      `<text x="516" y="${rowY + 17}" font-size="10.5" fill="${colors.amber}">` +
      `${escapeXml(requires)}</text>`
  }
  body +=
    `<line x1="476" y1="290" x2="832" y2="290" stroke="${colors.panelStroke}" ` +
    `stroke-dasharray="2 4"></line>`
  body += text(476, 310, 'only when the dispatcher can load the required auxiliary data', {
    size: 10.5,
    fill: colors.inkDim
  })

  const rendered = svg(880, 378, '9 SUMMARY STRATEGIES · TWO FAMILIES', body, {
    alt: altText
  })

  return { svg: rendered, alt: altText }
}

// The family-split overview.
export const families = buildFamiliesFigure()
