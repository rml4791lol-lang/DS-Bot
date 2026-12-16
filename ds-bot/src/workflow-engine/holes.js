// Literal `hole(...)` call sites in a workflow script. The confirmation card lists exactly
// this scan, and the engine checks each runtime call against the same line and column, so a
// computed name (or a call somewhere else) never counts as an approved hole. Pure, with no
// imports, so the client bundle can scan the same script it shows.

const isIdentifier = char => /[A-Za-z0-9_$]/.test(char)

// Read a quoted literal at `at` (the opening quote). Returns { text, end } or undefined.
function readLiteral(source, at) {
  const quote = source[at]
  if (quote !== "'" && quote !== '"' && quote !== '`') return undefined
  let index = at + 1
  let text = ''
  while (index < source.length) {
    const char = source[index]
    if (char === '\\') {
      const next = source[index + 1]
      if (next === undefined) return undefined
      // Names and prompts are plain text; keep the escaped character as written.
      text += next === 'n' ? '\n' : next === 't' ? '\t' : next
      index += 2
      continue
    }
    if (char === quote) {
      if (quote === '`' && source.slice(at + 1, index).includes('${')) return undefined
      return { text, end: index + 1 }
    }
    if (char === '\n' && quote !== '`') return undefined
    text += char
    index += 1
  }
  return undefined
}

const skipSpace = (source, at) => {
  let index = at
  while (index < source.length && /\s/.test(source[index])) index += 1
  return index
}

// Scan the script for `hole('<literal>'[, '<literal>'])` calls. Each entry names the call
// site by the 1-based line and column of the `hole` identifier, the position a stack frame
// points at when the guest runs the call. Line comments, block comments and strings are
// skipped, so text that only looks like a call is not listed.
export function literalHoles(body) {
  if (typeof body !== 'string' || body === '') return []
  const found = []
  let line = 1
  let column = 1
  let index = 0
  let state = 'code'
  let quote = ''
  while (index < body.length) {
    const char = body[index]
    if (char === '\n') {
      line += 1
      column = 1
      index += 1
      if (state === 'line') state = 'code'
      continue
    }
    if (state === 'line') {
      index += 1
      column += 1
      continue
    }
    if (state === 'block') {
      if (char === '*' && body[index + 1] === '/') {
        index += 2
        column += 2
        state = 'code'
        continue
      }
      index += 1
      column += 1
      continue
    }
    if (state === 'string') {
      if (char === '\\') {
        index += 2
        column += 2
        continue
      }
      if (char === quote) state = 'code'
      index += 1
      column += 1
      continue
    }
    // Code: comments and strings start here.
    if (char === '/' && body[index + 1] === '/') {
      state = 'line'
      index += 2
      column += 2
      continue
    }
    if (char === '/' && body[index + 1] === '*') {
      state = 'block'
      index += 2
      column += 2
      continue
    }
    if (char === "'" || char === '"' || char === '`') {
      state = 'string'
      quote = char
      index += 1
      column += 1
      continue
    }
    // A plain `hole` identifier, then whitespace, then `(`.
    if (char === 'h' && body.startsWith('hole', index)) {
      const before = index === 0 ? '' : body[index - 1]
      if (!isIdentifier(before) && before !== '.') {
        let at = index + 4
        while (at < body.length && /[ \t]/.test(body[at])) at += 1
        if (body[at] === '(') {
          const first = readLiteral(body, skipSpace(body, at + 1))
          if (first !== undefined) {
            let after = skipSpace(body, first.end)
            if (body[after] === ',' || body[after] === ')') {
              let prompt
              if (body[after] === ',') {
                const second = readLiteral(body, skipSpace(body, after + 1))
                if (second !== undefined) {
                  after = skipSpace(body, second.end)
                  if (body[after] === ',' || body[after] === ')') prompt = second.text
                } else {
                  // The second argument is not a literal; the hole is still listed by name.
                  prompt = undefined
                }
              }
              found.push({ name: first.text, ...(prompt === undefined ? {} : { prompt }), line, column })
            }
          }
        }
      }
      index += 4
      column += 4
      continue
    }
    index += 1
    column += 1
  }
  return found
}

// The same list without repeating a name: the confirmation card and the fill tool speak of
// a hole by its name, and a repeated name is already the runtime error the design names.
export function holeList(body) {
  const seen = new Set()
  const list = []
  for (const hole of literalHoles(body)) {
    if (seen.has(hole.name)) continue
    seen.add(hole.name)
    list.push({ name: hole.name, ...(hole.prompt === undefined ? {} : { prompt: hole.prompt }) })
  }
  return list
}

export { readLiteral }
