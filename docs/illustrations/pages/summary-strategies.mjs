// pages/summary-strategies.mjs
//
// Authoring source for the summary-strategies guide's illustrations.
// The nine strategy figures share one three-panel template, INPUT →
// ALGORITHM → OUTPUT, driven by a list of nine strategy descriptors.
// Each strategy becomes a named export keyed by its slug, and the
// overview figure is exported as `families`. Every identifier,
// threshold and cap in a descriptor is in the strategy's source file
// under `src/mcp/analysis-layer/summary-strategies/`.

import { colors, text, rect, line, dot, arrowRight, svg } from '../illus.mjs'

// ---- typography tables for the three-panel template -------------------
// Each line of a panel column is tagged with a single letter that picks
// both the fill colour and the font size, through the two tables below.
// K and A share accentSoft.
const LINE_FILL = {
  H: colors.ink,
  B: colors.inkSoft,
  M: colors.inkMuted,
  A: colors.accentSoft,
  T: colors.teal,
  W: colors.amber,
  R: colors.rose,
  D: colors.inkDim,
  K: colors.accentSoft
}
const LINE_SIZE = {
  H: 12,
  B: 11.5,
  M: 11,
  A: 11.5,
  T: 11.5,
  W: 11.5,
  R: 11.5,
  D: 10.5,
  K: 12
}

function escapeXml(value) {
  return String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

// ---- the three-panel geometry -------------------------------------------
// Three panels of one width share the canvas, with equal gaps between them
// for the arrows. The panels are as tall as the tallest descriptor needs.
const CANVAS_WIDTH = 900
const CANVAS_MARGIN = 28
const PANEL_WIDTH = 248
const PANEL_TOP = 52
const HEADER_HEIGHT = 38
const FIRST_BASELINE = 118
const LINE_STEP = 18.5
const SPACER_STEP = 11
const PANEL_BOTTOM_MARGIN = 24
const GAP = (CANVAS_WIDTH - 2 * CANVAS_MARGIN - 3 * PANEL_WIDTH) / 2
const PANEL_X = [0, 1, 2].map((i) => CANVAS_MARGIN + i * (PANEL_WIDTH + GAP))

// The baseline of the last text line of a column. An empty string or one
// starting with `S` is a spacer row.
function lastBaseline(lines) {
  let cursorY = FIRST_BASELINE
  let last = FIRST_BASELINE
  for (const ln of lines) {
    if (ln === '' || ln[0] === 'S') {
      cursorY += SPACER_STEP
      continue
    }
    last = cursorY
    cursorY += LINE_STEP
  }
  return last
}

// One labelled panel column (INPUT, ALGORITHM, or OUTPUT). Each `lines`
// entry is a `tag:text` string.
function renderPanel(x, height, label, dotFill, labelFill, lines) {
  // Panel body, header strip (rounded top, square bottom), divider, dot, caps label.
  let painted = rect(x, PANEL_TOP, PANEL_WIDTH, height, {
    radius: 10,
    fill: colors.panel,
    stroke: colors.panelStroke
  })
  painted += rect(x, PANEL_TOP, PANEL_WIDTH, HEADER_HEIGHT, { radius: 10, fill: colors.panelHead })
  painted += rect(x, PANEL_TOP + 24, PANEL_WIDTH, HEADER_HEIGHT - 24, { fill: colors.panelHead })
  painted += line(x, PANEL_TOP + HEADER_HEIGHT, x + PANEL_WIDTH, PANEL_TOP + HEADER_HEIGHT, {
    stroke: colors.panelStroke
  })
  painted += dot(x + 18, 76, 4, dotFill)
  painted += text(x + 32, 80, label, { size: 11.5, letterSpacing: '0.14em', fill: labelFill })

  let cursorY = FIRST_BASELINE
  for (const ln of lines) {
    if (ln === '' || ln[0] === 'S') {
      cursorY += SPACER_STEP
      continue
    }
    const tag = ln[0]
    painted += text(x + 20, cursorY, ln.slice(2), { size: LINE_SIZE[tag], fill: LINE_FILL[tag] })
    cursorY += LINE_STEP
  }
  return painted
}

// Shared three-panel diagram: INPUT → ALGORITHM → OUTPUT.
function diagram(strategy, panelHeight) {
  const { title, alt, IN, ALG, OUT } = strategy
  const height = PANEL_TOP + panelHeight + CANVAS_MARGIN
  const arrowY = PANEL_TOP + panelHeight / 2
  const gapInset = 6

  let body = ''
  body += renderPanel(PANEL_X[0], panelHeight, 'INPUT', colors.inkDim, colors.inkMuted, IN)
  body += arrowRight(PANEL_X[0] + PANEL_WIDTH + gapInset, arrowY, PANEL_X[1] - gapInset - 2, {
    color: colors.accent,
    lineColor: colors.accentDeep
  })
  body += renderPanel(PANEL_X[1], panelHeight, 'ALGORITHM', colors.accent, colors.accentSoft, ALG)
  body += arrowRight(PANEL_X[1] + PANEL_WIDTH + gapInset, arrowY, PANEL_X[2] - gapInset - 2, {
    color: colors.teal,
    lineColor: colors.tealDeep
  })
  body += renderPanel(PANEL_X[2], panelHeight, 'OUTPUT', colors.teal, colors.teal, OUT)

  const rendered = svg(CANVAS_WIDTH, height, title.toUpperCase() + ' · STRATEGY DATAFLOW', body, {
    alt
  })
  return { svg: rendered, alt }
}

// ---- the nine strategy descriptors -----------------------------------
const strategies = [
  {
    slug: 'rule-violation',
    title: 'rule-violation',
    alt:
      'rule-violation: the records on the page and the rules the domain registry returns for the ' +
      'model go in; the algorithm evaluates every rule against every record and tallies passes ' +
      'and failures; the output is, per rule, the passed and failed counts, severity, ' +
      'description, up to 10 failed ids and up to 3 example messages.',
    IN: [
      'H:Records on the page',
      'M:+ input.domainRegistry',
      'M:  .rules.getRulesForModel',
      'S',
      'D:scope includes [book]',
      'W:completed-books-need-rating',
      'W:  severity: warning',
      'R:books-need-author',
      'R:  severity: error',
      'S',
      'D:requires: domainRegistry'
    ],
    ALG: [
      'M:for each rule scoping',
      'M:the model:',
      'S',
      'A:iterate records',
      'A:rule.evaluate()',
      'A:tally pass / fail',
      'A:collect first 10 ids',
      'A:keep 3 distinct msgs'
    ],
    OUT: [
      'K:rules[name]',
      'B:passed / failed',
      'B:severity',
      'B:description',
      'B:failed_ids[]',
      'M:  (cap 10)',
      'B:example_messages[]',
      'M:  (cap 3)'
    ]
  },
  {
    slug: 'anomaly',
    title: 'anomaly',
    alt:
      'anomaly: a page of records goes in, and with fewer than 4 records the output is only ' +
      'insufficient_data; the algorithm flags numeric values whose z-score is above 2 and string ' +
      'or boolean values with 2 to 20 distinct values that make up less than 5% of the page; ' +
      'the output is the lists numeric_outliers and rare_values, each capped at 5.',
    IN: [
      'H:Page of N records',
      'M:N < 4: insufficient_data',
      'M:fields: first record',
      'S',
      'M:e.g. pages, N = 10:',
      'B:312, 285, 401, 268,',
      'B:297, 330, 275, 290,',
      'B:305, 2854',
      'D:mean 561.7, σ 764.9',
      'D:2854 → z = 3.00'
    ],
    ALG: [
      'H:Numeric fields:',
      'B:  mean, stddev',
      'A:  flag |z| > 2',
      'S',
      'H:String / boolean',
      'M:(2 to 20 distinct):',
      'A:  flag rate < 5%',
      'S',
      'M:each list: top 5'
    ],
    OUT: [
      'K:numeric_outliers[]',
      'B:  {field, id,',
      'B:   value, z}',
      'S',
      'K:rare_values[]',
      'B:  {field, value,',
      'B:   count, rate}'
    ]
  },
  {
    slug: 'coverage',
    title: 'coverage',
    alt:
      'coverage: all records and every field they carry go in; for each field the algorithm ' +
      'counts the values that are null, undefined or an empty string and divides by the number ' +
      'of records; the output is present, missing and missing_rate per field, and the list of ' +
      'sparse fields with a rate of 0.5 or more, worst first.',
    IN: [
      'H:All records, all',
      'H:fields:',
      'M:(present / records)',
      'S',
      'B:title    50/50',
      'B:rating   38/50',
      'B:notes    21/50',
      'B:genre_id 50/50'
    ],
    ALG: [
      'H:Per field:',
      'B:  count null,',
      'B:  undefined, ""',
      'S',
      'B:missing_rate =',
      'B:  missing / records',
      'A:Sparse if ≥ 0.5'
    ],
    OUT: [
      'K:coverage[field]',
      'B:  {present,',
      'B:   missing,',
      'B:   missing_rate}',
      'S',
      'K:sparse_fields[]',
      'W:  rate ≥ 0.5',
      'M:  worst first'
    ]
  },
  {
    slug: 'distribution',
    title: 'distribution',
    alt:
      'distribution: the records of a page go in, with the fields taken from the first record; ' +
      'the algorithm counts values of string, boolean and null fields with few distinct values, ' +
      'computes statistics for number fields and a range for ISO-date strings; the output is ' +
      'distributions, numericStats and dateRanges, and the finding shows the top 5 values.',
    IN: [
      "H:First record's",
      'H:fields, then',
      'H:scan all records:',
      'S',
      'B:status (string)',
      'B:pages (number)',
      'B:created_at (ISO date)',
      'B:title (many values)'
    ],
    ALG: [
      'H:Per field type:',
      'B:string/bool/null →',
      'A:  counts if ≤ 20',
      'A:  distinct, ≤ ½ records',
      'B:number → stats',
      'B:ISO-date string →',
      'A:  range (and counts)',
      'M:else → skipped'
    ],
    OUT: [
      'K:distributions',
      'B:  {field: counts}',
      'K:numericStats',
      'B:  min/max/avg/',
      'B:  median/count',
      'K:dateRanges',
      'B:  earliest/latest/',
      'B:  count',
      'M:top 5 in finding'
    ]
  },
  {
    slug: 'entity-extraction',
    title: 'entity-extraction',
    alt:
      'entity-extraction: the records of a page go in, and every key other than id that ends in ' +
      '_id is a field to tally; the algorithm skips null and missing values, counts each value as ' +
      'text, sorts by count and takes the top 5; the output is, per field, total_refs, ' +
      'unique_refs and the top entries with id and count.',
    IN: [
      'H:Records with keys',
      'H:ending in _id',
      'M:(other than ‘id’):',
      'S',
      'B:author_id: a-3',
      'B:author_id: a-7',
      'B:genre_id:  g-software',
      'B:genre_id:  g-architecture'
    ],
    ALG: [
      'H:For each such key',
      'M:(union over records):',
      'S',
      'A:skip null / missing',
      'A:count per String(value)',
      'A:sort descending',
      'A:take top 5'
    ],
    OUT: [
      'K:fields[name]',
      'B:  total_refs',
      'B:  unique_refs',
      'B:  top: [',
      'B:    {id, count}',
      'B:    up to 5',
      'B:  ]'
    ]
  },
  {
    slug: 'temporal',
    title: 'temporal',
    alt:
      'temporal: the ISO-date fields of the first record, with their values across the page, go ' +
      'in; the algorithm picks day, week or month buckets from the span in days, counts the ' +
      'records per bucket and counts the empty buckets inside the span; the output is, per ' +
      'field, bucket, earliest, latest, span_days, per_bucket and empty_buckets.',
    IN: [
      'H:ISO-date fields of',
      'H:the first record:',
      'M:created_at values:',
      'B:2024-01-04',
      'B:2024-02-11',
      'B:2024-10-22',
      'B:…'
    ],
    ALG: [
      'H:Pick bucket size:',
      'B:  span ≤ 14d  day',
      'B:  span ≤ 90d  week',
      'B:  else      month',
      'S',
      'B:Bucket + walk;',
      'A:count empty buckets'
    ],
    OUT: [
      'K:fields[name]',
      'B:  bucket',
      'B:  earliest/latest',
      'B:  span_days',
      'B:  per_bucket{}',
      'B:  empty_buckets'
    ]
  },
  {
    slug: 'semantic-cluster',
    title: 'semantic-cluster',
    alt:
      'semantic-cluster: records with their embeddings go in, and at least k of them must be ' +
      'embedded; the algorithm takes the first k embedded records as anchors and assigns every ' +
      'embedded record to the anchor with the smallest cosine distance; the output is clusters ' +
      'keyed cluster_N, each with size, mean_distance, a representative id and hint, and member_ids.',
    IN: [
      'H:Records +',
      'H:embeddings',
      'M:Float32Array(384)',
      'S',
      'B:rec1: [embedding]',
      'B:rec2: [embedding]',
      'B:…',
      'M:needs ≥ k embedded',
      'S',
      'D:requires: embeddings'
    ],
    ALG: [
      'H:Pick first k',
      'H:embedded records',
      'H:as anchors',
      'M:(default k = 5)',
      'S',
      'H:Each embedded record:',
      'A:cosine dist to',
      'A:  each anchor;',
      'A:assign nearest'
    ],
    OUT: [
      'K:clusters{}',
      'M:  keyed cluster_N',
      'B:  size',
      'B:  mean_distance',
      'B:  representative_',
      'B:    id + hint',
      'M:    (title, name',
      'M:     or subject)',
      'B:  member_ids[]'
    ]
  },
  {
    slug: 'concept-touch',
    title: 'concept-touch',
    alt:
      'concept-touch: the records of a page, their edges and the concepts the domain registry ' +
      'returns for the model go in; for each concept the algorithm takes the concept models other ' +
      'than the current one as targets and counts the records with at least one edge into a ' +
      'target; the output is, per concept, touched and total, target_models, touched_by_target ' +
      'and up to 10 missing_ids.',
    IN: [
      'H:Records + edges +',
      'H:input.domainRegistry',
      'M:  .knowledge',
      'M:  .getConceptsForModel',
      'S',
      'M:Concept "catalogue"',
      'B:  = [book, author,',
      'B:      genre]',
      'S',
      'D:requires: edges,',
      'D:  domainRegistry'
    ],
    ALG: [
      'H:For each concept',
      'H:covering the model:',
      'B:  targets =',
      'B:   concept.models',
      'B:   - { model }',
      'A:  count records',
      'A:  with ≥ 1 edge',
      'A:  into any target'
    ],
    OUT: [
      'K:concepts[name]',
      'B:  touched / total',
      'B:  target_models[]',
      'B:  touched_by_',
      'B:    target{model}',
      'B:  missing_ids[]',
      'M:   (first 10 with',
      'M:    no touch)'
    ]
  },
  {
    slug: 'relationship-coverage',
    title: 'relationship-coverage',
    alt:
      'relationship-coverage: the records of a page and their edges from the persisted ' +
      'ingested_edges table go in; for each edge type the algorithm counts the records with an ' +
      'edge, computes coverage as a rounded percentage of the page, the mean and maximum degree ' +
      'and the target models, and lists the first 10 records without an edge; the output is ' +
      'edge_types with those fields.',
    IN: [
      'H:Records + edges',
      'H:from the persisted',
      'H:ingested_edges',
      'S',
      'B:belongsTo:author',
      'B:belongsTo:genre',
      'S',
      'D:requires: edges'
    ],
    ALG: [
      'H:Per edge_type:',
      'B:  unique src_ids',
      'B:  coverage_pct =',
      'B:   round(100 ×',
      'B:   unique / records)',
      'A:  mean degree',
      'A:  max degree',
      'A:  target dist.',
      'A:  first 10 gaps'
    ],
    OUT: [
      'K:edge_types[name]',
      'B:  coverage_pct',
      'B:  mean_degree',
      'B:  max_degree',
      'B:  target_models{}',
      'B:  gap_ids[]',
      'M:   (first 10 page',
      'M:    ids, no edge)'
    ]
  }
]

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

// Build one figure per strategy, exported by slug. The panels share one
// height: that of the tallest descriptor.
const panelHeight =
  Math.max(
    ...strategies.flatMap((strategy) => [strategy.IN, strategy.ALG, strategy.OUT].map(lastBaseline))
  ) +
  PANEL_BOTTOM_MARGIN -
  PANEL_TOP
const strategyFigures = {}
for (const strategy of strategies) {
  strategyFigures[strategy.slug] = diagram(strategy, panelHeight)
}

// The family-split overview.
export const families = buildFamiliesFigure()

// Per-strategy exports — each named after the slug, with `-` swapped to
// camelCase so the identifier is a valid JS export name. The build
// script reads exports by name and writes one .svg per export; the
// remark plugin resolves `<!-- illustration: summary-strategies#... -->`
// markers against these names.
export const ruleViolation = strategyFigures['rule-violation']
export const anomaly = strategyFigures['anomaly']
export const coverage = strategyFigures['coverage']
export const distribution = strategyFigures['distribution']
export const entityExtraction = strategyFigures['entity-extraction']
export const temporal = strategyFigures['temporal']
export const semanticCluster = strategyFigures['semantic-cluster']
export const conceptTouch = strategyFigures['concept-touch']
export const relationshipCoverage = strategyFigures['relationship-coverage']
