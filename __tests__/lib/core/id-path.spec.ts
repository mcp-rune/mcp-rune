import { encodeIdPath, IdPathError } from '#src/core/id-path.js'

describe('encodeIdPath', () => {
  it('an id reaches the wire as it did, encoded only where it would change the path', () => {
    expect(encodeIdPath('a%20b')).toBe('a%20b')
    expect(encodeIdPath('10.1000%2F182')).toBe('10.1000%2F182')
    expect(encodeIdPath('titles/42/assets/7')).toBe('titles/42/assets/7')
    expect(encodeIdPath('7?include=author')).toBe('7%3Finclude%3Dauthor')
    expect(encodeIdPath('7#top')).toBe('7%23top')
    expect(encodeIdPath('50%')).toBe('50%25')
    expect(encodeIdPath('a b')).toBe('a%20b')
  })

  it('a dot segment is refused, as written or encoded', () => {
    for (const id of ['..', '.', '../../users', 'titles/42/..', 'a/./b', '%2E%2E', '%2e']) {
      expect(() => encodeIdPath(id), id).toThrow(IdPathError)
    }
    expect(() => encodeIdPath('..')).toThrow(/"\.\."/)
  })

  it('a dot segment beside an encoded separator is refused', () => {
    for (const id of ['..%2F..%2Fusers', '%2e%2e%2fusers', '..%5C..%5Cusers', 'a%2F.%2Fb']) {
      expect(() => encodeIdPath(id), id).toThrow(IdPathError)
    }
    expect(encodeIdPath('10.1000%2F182')).toBe('10.1000%2F182')
  })
})
