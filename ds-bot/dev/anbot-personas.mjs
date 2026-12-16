// Builds the persona UI avatars into a client module.
//
//   node dev/anbot-personas.mjs       writes src/client/marks/personas.js
//
// Source frames: assets/personas/<id>/ui/open-160.webp and closed-160.webp, the square
// avatars that assets/personas/pipeline/build_ui_sizes.py derives from the seven-frame
// live set. The dex shows a native agent's Bot with its persona, so the client needs
// them inlined the same way dev/anbot-assets.mjs inlines the built-in marks.
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const PLUGIN = dirname(dirname(fileURLToPath(import.meta.url)))
const PERSONAS = join(PLUGIN, 'assets', 'personas')
const OUT = join(PLUGIN, 'src', 'client', 'marks', 'personas.js')

const dataUrl = file => `data:image/webp;base64,${readFileSync(file).toString('base64')}`

// Only a persona with both 160px frames is bundled; deepseek has a master but no live set.
const ids = readdirSync(PERSONAS, { withFileTypes: true })
  .filter(entry => entry.isDirectory())
  .map(entry => entry.name)
  .filter(id => ['open-160.webp', 'closed-160.webp'].every(frame => existsSync(join(PERSONAS, id, 'ui', frame))))
  .sort()

const entries = ids.map(id => [id, {
  open: dataUrl(join(PERSONAS, id, 'ui', 'open-160.webp')),
  closed: dataUrl(join(PERSONAS, id, 'ui', 'closed-160.webp')),
}])

const body = `// Generated from assets/personas by \`node dev/anbot-personas.mjs\`. Do not edit by hand.
// Persona avatars: 160px open and closed (blink) webp frames inlined as data URLs.
export const PERSONA_AVATARS = {
${entries.map(([id, frames]) => `  ${JSON.stringify(id)}: { open: ${JSON.stringify(frames.open)}, closed: ${JSON.stringify(frames.closed)} },`).join('\n')}
}
`

writeFileSync(OUT, body)
console.log(`wrote ${OUT} (${entries.length} personas: ${ids.join(', ')})`)
