/**
 * What text from the backend a view may put in a message it sends as the
 * user. A record's id is the one value a view takes from the backend into
 * such a message, and a backend whose people choose ids (slugs, natural
 * keys) could otherwise have an id speak for the person: a sentence, a
 * right-to-left override that makes the host show the message differently
 * from what the model reads, or text long enough to bury what was asked.
 *
 * Its own module, which imports nothing, so every view that sends a
 * message as the user reads ids the same way.
 */

/**
 * A plain identifier: 1 to 128 of the letters, digits and punctuation that
 * integers, UUIDs, slugs, base64 and base64url values, URNs and encoded
 * paths are written in, and nothing else, no space, quote, control or
 * formatting character. It decides which text from the backend a view
 * sends as the user; this is the one place to widen it.
 */
export const PLAIN_IDENTIFIER = /^[A-Za-z0-9._:@~+=%/-]{1,128}$/

/**
 * Whether `value` is a plain identifier (`PLAIN_IDENTIFIER`): a string that
 * matches it, or a finite number whose text does.
 */
export function isPlainIdentifier(value: unknown): value is string | number {
  if (typeof value === 'number')
    return Number.isFinite(value) && PLAIN_IDENTIFIER.test(String(value))
  return typeof value === 'string' && PLAIN_IDENTIFIER.test(value)
}
