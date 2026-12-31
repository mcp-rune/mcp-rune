// The scaffold's `src/models/index.ts`, modelled for the guide fences marked
// check=scaffold: it mirrors `templates/advanced/src/models/index.ts.ejs` in
// the mcp-rune-cli repository, rendered with domain, apps and OAuth enabled,
// and declares exactly what that file exports, typed as the template types
// it. The model keys `book` and `author` stand for the reader's own models.

import type { Author } from './author.js'
import type { Book } from './book.js'

export declare const MODEL_CLASSES: {
  book: typeof Book
  author: typeof Author
}

export { Author } from './author.js'
export { Book } from './book.js'
