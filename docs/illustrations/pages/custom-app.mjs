// pages/custom-app.mjs
//
// Authoring source for the custom-app guide's illustrations: the
// decision from the fields a definition sets to what the registry does
// with it, and the directory anatomy tree.

import { colors, text, rect, line, arrowDown, svg, colorizeTree } from '../illus.mjs'

// Build the "What does the definition set?" decision figure. A question
// pill fans out into four columns: the fields the definition sets, then
// the outcome in `src/mcp/apps/lib/registry.ts`.
function buildDecideFigure() {
  const width = 880
  const height = 330

  const altText =
    'A decision from what an app definition sets to what the registry does. ' +
    'toolName, handleToolCall, resourceUri and getHtml: the interactive widget, ' +
    'whose tool is registered and whose view is served. toolName and ' +
    'handleToolCall without resourceUri: a tool with no view. No toolName: ' +
    'the app is dropped, skipped by the registry constructor and refused by ' +
    'registerApp. toolName and resourceUri without handleToolCall: the view ' +
    'is served and the tool is not registered.'

  const columns = [
    {
      centreX: 125,
      sets: ['toolName + handleToolCall', '+ resourceUri + getHtml'],
      name: 'Interactive widget',
      does: ['tool is registered', 'view is served'],
      accent: colors.accent
    },
    {
      centreX: 335,
      sets: ['toolName + handleToolCall', 'no resourceUri'],
      name: 'Tool, no view',
      does: ['tool is registered', 'no view is served'],
      accent: colors.amber
    },
    {
      centreX: 545,
      sets: ['no toolName', ''],
      name: 'Dropped',
      does: ['AppRegistry skips it', 'registerApp throws'],
      accent: colors.rose
    },
    {
      centreX: 755,
      sets: ['toolName + resourceUri', 'no handleToolCall'],
      name: 'View, no tool',
      does: ['view is served', 'tool is not registered'],
      accent: colors.teal
    }
  ]

  const middleX = width / 2
  let body = ''

  body += rect(middleX - 150, 48, 300, 34, {
    radius: 9,
    fill: colors.panelHead,
    stroke: colors.panelStroke
  })
  body += text(middleX, 70, 'What does the definition set?', {
    size: 12.5,
    fill: colors.ink,
    anchor: 'middle'
  })

  // Fan-out spine: a short drop, then a bar across the column centres.
  body += line(middleX, 82, middleX, 100, { stroke: colors.lineMid, strokeWidth: 1.4 })
  body += line(columns[0].centreX, 100, columns[3].centreX, 100, {
    stroke: colors.lineMid,
    strokeWidth: 1.4
  })
  for (const column of columns) {
    body += line(column.centreX, 100, column.centreX, 120, {
      stroke: colors.lineMid,
      strokeWidth: 1.4
    })
    body +=
      `<path d="M${column.centreX - 4} 116 L${column.centreX} 124 ` +
      `L${column.centreX + 4} 116 Z" fill="${column.accent}"></path>`
  }

  for (const column of columns) {
    body += text(column.centreX, 142, column.sets[0], {
      size: 11,
      fill: colors.inkSoft,
      anchor: 'middle'
    })
    if (column.sets[1]) {
      body += text(column.centreX, 160, column.sets[1], {
        size: 11,
        fill: colors.inkSoft,
        anchor: 'middle'
      })
    }
    body += arrowDown(column.centreX, 170, 194, { color: column.accent })

    const cardWidth = 196
    const cardX = column.centreX - cardWidth / 2
    const cardY = 200
    body += rect(cardX, cardY, cardWidth, 104, {
      radius: 10,
      fill: colors.panel,
      stroke: colors.panelStroke
    })
    body += rect(cardX, cardY, cardWidth, 38, { radius: 10, fill: colors.panelHead })
    body += rect(cardX, cardY + 26, cardWidth, 12, { fill: colors.panelHead })
    body += text(column.centreX, cardY + 24, column.name, {
      size: 13,
      fill: column.accent,
      anchor: 'middle'
    })
    let rowY = cardY + 64
    for (const outcome of column.does) {
      body += `<circle cx="${cardX + 20}" cy="${rowY - 3}" r="2.5" fill="${column.accent}"></circle>`
      body += text(cardX + 32, rowY, outcome, { size: 11.5, fill: colors.inkSoft })
      rowY += 22
    }
  }

  const rendered = svg(width, height, 'CUSTOM APP · WHAT THE REGISTRY DOES', body, {
    alt: altText
  })
  return { svg: rendered, alt: altText }
}

// Build the "Anatomy of a framework app" tree. Plain colorized ASCII.
function buildAnatomyFigure() {
  const ascii = `src/mcp/apps/
├── show-model-app/
│   ├── index.ts              ← server-side AppDefinition factory + handleToolCall
│   └── ui/                   ← iframe source (HTML + app.ts + styles)
│       ├── app.ts
│       ├── index.html
│       └── styles.css
└── dist/
    └── show-model-app.html   ← single-file iframe bundle (Vite output)`

  const altText =
    'Directory tree of show-model-app: a server-side index.ts (the ' +
    'AppDefinition factory and handleToolCall), a ui/ folder with the ' +
    'iframe source (app.ts, index.html, styles.css), and a sibling dist/ ' +
    'with the bundled show-model-app.html iframe.'

  return { svg: colorizeTree(ascii), alt: altText }
}

export const decide = buildDecideFigure()
export const anatomy = buildAnatomyFigure()
