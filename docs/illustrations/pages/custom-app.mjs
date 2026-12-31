// pages/custom-app.mjs
//
// Authoring source for the custom-app guide's illustration: the
// directory anatomy tree.

import { colorizeTree } from '../illus.mjs'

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

export const anatomy = buildAnatomyFigure()
