// Builds the local-agent character art into a client module.
//
//   node dev/agent-portraits.mjs        writes src/client/marks/agent-portraits.js
//
// Source: assets/marks/<slot>-160.webp, the 160px open frame of the character art
// that the first picker already shipped. A Bot whose engine is a local CLI wears
// this art by default; the CLI's official mark remains its card logo.
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const PLUGIN = dirname(dirname(fileURLToPath(import.meta.url)))
const ASSETS = join(PLUGIN, 'assets', 'marks')
const OUT = join(PLUGIN, 'src', 'client', 'marks', 'agent-portraits.js')

// Local-agent route -> [asset slot, label]. Only the vendors that had character art.
const SLOTS = [
  ['codex-cli', 'gpt', 'GPT'],
  ['kimi-cli', 'kimi', 'Kimi'],
  ['claude-code', 'claude', 'Claude'],
  ['gemini-cli', 'gemini', 'Gemini'],
  ['glm-cli', 'glm', 'GLM'],
  ['qwen-code', 'qwen', 'Qwen'],
]

const dataUrl = file => {
  const bytes = readFileSync(join(ASSETS, file))
  return `data:image/webp;base64,${bytes.toString('base64')}`
}

const entries = SLOTS.map(([route, slot, label]) => [route, {
  label,
  image: dataUrl(`${slot}-160.webp`),
}])

const body = `// Generated from assets/marks by \`node dev/agent-portraits.mjs\`. Do not edit by hand.
// The character art the agent vendors got in the first picker, kept for the
// default avatar of a Bot that runs on that vendor's local CLI. The CLI's official
// mark stays the logo of its card; this art is only the Bot's face.
export const AGENT_PORTRAITS = {
${entries.map(([route, portrait]) => `  ${JSON.stringify(route)}: { label: ${JSON.stringify(portrait.label)}, image: ${JSON.stringify(portrait.image)} },`).join('\n')}
}
`

writeFileSync(OUT, body)
console.log(`wrote ${OUT} (${entries.length} routes)`)
