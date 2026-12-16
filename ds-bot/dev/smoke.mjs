// API-level smoke test of the Bot team on a mock bench (dev/bench.sh). It drives the main
// flows through POST /api/bot, waits for the team to go quiet after each step, and checks
// the saved state and the mock model's log. Run it on a freshly reset bench whose check
// line is low enough for a few long replies to cross it, yet well above the ~16k tokens
// of system prompt and tools, so a condensed part can fall back below it:
//
//   CONTEXT_WINDOW=100000 CHECK_RATIO=0.45 dev/bench.sh smoke 3096 8796 reset && node dev/smoke.mjs smoke 3096
//
// `--out <file>` writes a normalized transcript (names instead of ids, sorted where the
// order depends on timing), so two runs, before and after a refactor, can be diffed.
import { existsSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { modelsFor } from '../src/client/agent-routes.js'
import { SURVEY } from './workflow-scripts.mjs'

const [name, port, ...rest] = process.argv.slice(2)
if (!name || !port) {
  console.error('usage: node dev/smoke.mjs <bench-name> <web-port> [--out <file>]')
  process.exit(2)
}
const outFile = rest[0] === '--out' ? rest[1] : undefined
const ROOT = dirname(dirname(dirname(fileURLToPath(import.meta.url))))
const HOME = join(ROOT, `.dsh-test-${name}`)
const BASE = `http://127.0.0.1:${port}`
const QUIET_MS = 2500
const STEP_TIMEOUT_MS = 120_000

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
const readJson = path => JSON.parse(readFileSync(path, 'utf8'))
const mockLog = () => {
  try {
    return readFileSync(join(HOME, 'mock.jsonl'), 'utf8').split('\n').filter(Boolean).map(line => JSON.parse(line))
  } catch (error) {
    if (error.code === 'ENOENT') return []
    throw error
  }
}

async function login() {
  const log = readFileSync(join(HOME, 'web.log'), 'utf8')
  const url = log.match(new RegExp(`http://127\\.0\\.0\\.1:${port}/\\?token=[^\\s]+`))?.[0]
  if (!url) throw new Error('no login URL in web.log')
  const response = await fetch(url, { redirect: 'manual' })
  const cookies = response.headers.getSetCookie().map(cookie => cookie.split(';')[0])
  if (cookies.length === 0) throw new Error(`login returned no cookie (${response.status})`)
  return cookies.join('; ')
}

const cookie = await login()
async function api(endpoint, payload = {}) {
  const response = await fetch(`${BASE}/api/bot`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie },
    body: JSON.stringify({ endpoint, payload }),
  })
  const result = await response.json()
  if (!result.ok) throw new Error(`${endpoint}: ${result.error?.message ?? JSON.stringify(result)}`)
  return result.value
}

const state = () => readJson(join(HOME, 'bot', 'state.json'))
const botNamed = wanted => Object.values(state().bots).find(bot => bot.name === wanted)
const roomNamed = wanted => Object.values(state().rooms).find(room => room.name === wanted)

// Quiet: no Bot shows an activity and the mock has taken no call for QUIET_MS. Deliveries
// start a moment after a turn ends, so activity alone is not enough.
async function settle() {
  const deadline = Date.now() + STEP_TIMEOUT_MS
  let calls = mockLog().length
  let since = Date.now()
  while (Date.now() < deadline) {
    await sleep(400)
    const { activity = {} } = await api('state')
    const now = mockLog().length
    if (now !== calls || Object.keys(activity).length > 0) {
      calls = now
      since = Date.now()
    } else if (Date.now() - since >= QUIET_MS) {
      return
    }
  }
  throw new Error('the team did not go quiet')
}

// Ids differ between runs, so the transcript names Bots, groups and Sessions by owner.
function normalized() {
  const current = state()
  const nameOf = id => current.bots[id]?.name ?? current.rooms[id]?.name ?? (id ? 'unknown' : null)
  const sessionOwner = (sessionId) => {
    for (const bot of Object.values(current.bots)) {
      if (bot.id === sessionId || bot.sessionId === sessionId || (bot.segments ?? []).some(part => part.sessionId === sessionId)) return bot.name
    }
    for (const room of Object.values(current.rooms)) {
      if (room.id === sessionId) return `group ${room.name}`
      for (const [botId, groupSession] of Object.entries(room.sessions ?? {})) {
        if (groupSession === sessionId) return `${nameOf(botId)} in ${room.name}`
      }
    }
    return 'unknown'
  }
  const sorted = list => [...list].sort()
  return {
    bots: Object.values(current.bots).map(bot => ({
      name: bot.name,
      role: bot.role,
      model: bot.model ?? null,
      main: current.mainBotIds.includes(bot.id),
      pinned: bot.pinned === true,
      hidden: bot.hidden === true,
      parts: 1 + (bot.segments ?? []).length,
      createdBy: nameOf(bot.createdBy),
    })).sort((a, b) => a.name.localeCompare(b.name)),
    rooms: Object.values(current.rooms).map(room => ({
      name: room.name,
      members: sorted(room.members.map(nameOf)),
      admin: nameOf(room.admin),
      mode: room.mode,
      notice: room.notice,
      log: sorted((room.log ?? []).map(line => `${line.kind ?? 'say'} ${line.who}: ${String(line.text).slice(0, 48)}`)),
      groupSessions: sorted(Object.keys(room.sessions ?? {}).map(nameOf)),
    })),
    exchanges: sorted(current.exchanges.map(entry => `${entry.role} ${nameOf(entry.from) ?? 'You'} -> ${nameOf(entry.to)}: ${entry.text.slice(0, 40)}`)),
    questions: sorted(Object.keys(current.questions ?? {}).map(sessionOwner)),
  }
}

// What the mock said during a step, without timing-dependent order, clock times or filler
// length.
const said = calls => calls.flatMap(call => (call.out ?? []).map(block => (block.type === 'tool_use'
  ? `tool ${block.name} ${JSON.stringify(block.input).slice(0, 60)}`
  : block.type === 'text' ? `text ${block.text.replace(/…\(\d+\)$/, '…').replace(/\d\d-\d\d \d\d:\d\d/g, 'MM-DD hh:mm').slice(0, 60)}` : block.type))).sort()

const transcript = []
const failures = []
async function step(title, run, check) {
  const before = mockLog().length
  const started = Date.now()
  let value
  try {
    value = await run()
    await settle()
  } catch (error) {
    failures.push(`${title}: ${error.message}`)
    console.log(`FAIL ${title}: ${error.message}`)
    return undefined
  }
  const calls = mockLog().slice(before)
  const problem = await (async () => {
    try { return await check?.(value, calls) } catch (error) { return error.message }
  })()
  transcript.push({ step: title, said: said(calls), state: normalized() })
  if (problem) {
    failures.push(`${title}: ${problem}`)
    console.log(`FAIL ${title}: ${problem}`)
  } else {
    console.log(`ok   ${title} (${((Date.now() - started) / 1000).toFixed(1)} s, ${calls.length} model calls)`)
  }
  return value
}
const expect = (condition, message) => (condition ? undefined : message)
const saidText = (calls, pattern) => calls.some(call => (call.out ?? []).some(block => block.type === 'text' && pattern.test(block.text)))

const send = (sessionId, text) => api('send', { sessionId, text })
const chief = () => botNamed('Chief')

let models = []
await step('bootstrap: Chief waits for a model', () => api('state'), (value, calls) => {
  const current = state()
  const bots = Object.values(current.bots)
  // The model card offers DS Bot models only; a CLI found on this machine is no pick there.
  models = modelsFor(value.models)
  return expect(bots.length === 1 && bots[0].name === 'Chief' && current.mainBotIds[0] === bots[0].id, 'expected one Main Bot named Chief')
    ?? expect(bots[0].model === undefined && bots[0].kickoff !== undefined, 'Chief should hold its greeting until a model is picked')
    ?? expect(value.bots[0].waiting === true, 'the view should show Chief as waiting')
    ?? expect(calls.length === 0, `Chief called the model ${calls.length} times before it had one`)
    ?? expect(models.length > 0, 'no models listed for the model card')
})

await step('user picks a model; Chief greets and asks in its reply', () => api('update-bot', { id: chief().id, model: models.at(-1).ref }), (_value, calls) => {
  const current = state()
  return expect(chief().model === models.at(-1).ref, `Chief runs on ${chief().model}`)
    ?? expect(chief().kickoff === undefined, 'the greeting is still held')
    ?? expect(!current.questions?.[chief().sessionId ?? chief().id], 'the greeting should not leave a question card')
    ?? expect(saidText(calls, /先让团队帮你做哪块/), 'expected Chief to ask in its reply')
})

// #98: the user makes a lead first; the sentence then makes a proposal, and only the
// user's agree creates the Bot.
const mentorId = await step('user makes Mentor a lead', async () => {
  const mentor = await api('create-bot', { name: 'Mentor', role: 'Lead', instructions: 'Lead the research line.' })
  await api('set-main', { id: mentor.id, main: true })
  return mentor.id
}, id => expect(state().mainBotIds.length === 2 && state().mainBotIds[1] === id, 'Mentor is not the second Main Bot'))

await step('one sentence makes a proposal card and creates nothing', () => send(chief().id, '创建一个叫Writer的bot，归Mentor管'), (_value, calls) => {
  const proposal = Object.values(state().proposals ?? {}).find(entry => entry.name === 'Writer')
  return expect(proposal?.state === 'proposed', 'no proposed Writer')
    ?? expect(botNamed('Writer') === undefined, 'Writer exists before the user agreed')
    ?? expect(calls.some(call => (call.out ?? []).some(block => block.type === 'tool_use' && block.name === 'propose_bot')), 'Anbot did not call propose_bot')
})

await step('agree creates Writer under Mentor, new, with its first two work orders', async () => {
  const proposal = Object.values(state().proposals ?? {}).find(entry => entry.name === 'Writer')
  if (!proposal) throw new Error('no Writer proposal')
  await api('proposal-agree', { id: proposal.id })
}, async () => {
  const writer = botNamed('Writer')
  if (!writer) return 'no Writer after agree'
  const view = await api('state')
  const seen = view.bots.find(entry => entry.id === writer.id)
  const works = [...Object.values(state().works ?? {}), ...Object.values(state().closedWorks ?? {})].filter(work => work?.to === writer.id)
  return expect(writer.createdBy === chief().id, 'Writer was not created by Anbot')
    ?? expect(writer.createdVia === 'proposal', 'Writer does not record that it came from a proposal')
    ?? expect(writer.managers?.length === 1 && writer.managers[0] === mentorId, 'Writer is not under Mentor')
    ?? expect(seen?.isNew === true, 'Writer is not shown as new')
    ?? expect(works.length === 2 && works.every(work => work.from === chief().id), `Writer has ${works.length} first work orders, not two from Anbot`)
})

await step('a second sentence makes another proposal card', () => send(chief().id, '创建一个叫Scout的bot，归Mentor管'), () => {
  const proposal = Object.values(state().proposals ?? {}).find(entry => entry.name === 'Scout')
  return expect(proposal?.state === 'proposed', 'no proposed Scout')
    ?? expect(botNamed('Scout') === undefined, 'Scout exists before the user agreed')
})

const scoutId = await step('a revise message changes that card and records what changed', async () => {
  const proposal = Object.values(state().proposals ?? {}).find(entry => entry.name === 'Scout')
  if (!proposal) throw new Error('no Scout proposal')
  await send(chief().id, `Revise the Bot proposal (id: ${proposal.id}): 叫Eagle，归Mentor管`)
  return proposal.id
}, (id, calls) => {
  const record = state().proposals?.[id]
  return expect(record?.name === 'Eagle', `Scout was not renamed (${record?.name})`)
    ?? expect(record?.changes?.some(change => change.field === 'Name' && change.to === 'Eagle'), 'the card does not record the name change')
    ?? expect(calls.some(call => (call.out ?? []).some(block => block.type === 'tool_use' && block.name === 'revise_bot_proposal')), 'Anbot did not call revise_bot_proposal')
})

await step('drop ends the proposal and creates nothing', () => api('proposal-drop', { id: scoutId }), () => {
  const record = state().proposals?.[scoutId]
  return expect(record?.state === 'dropped', `Scout's proposal is ${record?.state}`)
    ?? expect(botNamed('Eagle') === undefined, 'Eagle exists after drop')
})

// The mock calls dsh's ask_user_question for 阻塞提问 whenever the request offers it.
await step('a Bot is not offered dsh\'s blocking question tool', () => send(botNamed('Writer').id, '阻塞提问'), (_value, calls) => {
  const asked = calls.some(call => (call.out ?? []).some(block => block.type === 'tool_use' && block.name === 'ask_user_question'))
  return expect(!asked, 'Writer called ask_user_question')
    ?? expect(saidText(calls, /^收到：阻塞提问/), 'expected Writer to answer in its reply')
})

const writerChat = () => botNamed('Writer').sessionId ?? botNamed('Writer').id
const pendingQuestion = () => state().questions?.[writerChat()]
const userChoice = '写初稿'
let pendingQuestionId
await step('Writer opens an asynchronous question and ends its turn', () => send(writerChat(), '多选'), (_value, calls) => {
  const question = pendingQuestion()
  pendingQuestionId = question?.id
  return expect(question?.options.some(option => option.label === userChoice) && question.callId, 'Writer did not leave a question card tied to its tool call')
    ?? expect(calls.some(call => call.out?.some(block => block.type === 'tool_use' && block.name === 'ask_user')), 'the native turn did not call ask_user')
})
await step('Chief finishes independent work while Writer waits for an answer', () => send(chief().id, '独立检查问题卡是否阻塞'), (_value, calls) => {
  return expect(saidText(calls, /^收到：独立检查问题卡是否阻塞/), 'Chief did not finish its independent turn')
    ?? expect(pendingQuestionId !== undefined && pendingQuestion()?.id === pendingQuestionId, 'Writer lost its question while Chief worked')
})
await step('answering the card delivers the selected option to Writer', () => api('answer-question', {
  sessionId: writerChat(), questionId: pendingQuestionId, answer: { selected: [userChoice] },
}), async (_value, calls) => {
  const chat = await api('chat', { botId: botNamed('Writer').id })
  const answered = chat.items.some(item => item.kind === 'answer' && item.answers?.some(answer =>
    answer.id === pendingQuestionId && answer.selected?.length === 1 && answer.selected[0] === userChoice))
  return expect(pendingQuestion() === undefined, 'Writer kept the answered card open')
    ?? expect(answered, 'Writer’s Session did not record the selected option for the original question')
    ?? expect(calls.some(call => call.last?.includes('answer_to_pending_question')), 'the answer did not reach the model')
})

// show_view: an options card waits in state.views. The key is the chat's Session
// id — the Bot id until its chat first moves to a fresh part (chatOf).
await step('Writer shows an options view', () => send(botNamed('Writer').id, '视图选项'), () => {
  const chat = botNamed('Writer').sessionId ?? botNamed('Writer').id
  const view = state().views?.[chat]
  return expect(view?.title === 'Pick a lane' && typeof view.id === 'string', `no pending view (${JSON.stringify(state().views)})`)
    ?? expect(view.callId !== undefined, 'the view does not carry its call')
})
await step('the view answer reaches Writer and clears the card', () => {
  const chat = botNamed('Writer').sessionId ?? botNamed('Writer').id
  return api('view-reply', {
    sessionId: chat,
    viewId: state().views[chat].id,
    action: 'lane',
    values: { selected: ['Ship now'] },
  })
}, (_value, calls) => {
  const chat = botNamed('Writer').sessionId ?? botNamed('Writer').id
  return expect(state().views?.[chat] === undefined, 'the view is still open')
    // DSH may prepend whitespace to the reply payload.
    ?? expect(calls.some(call => call.last?.trimStart().startsWith('{"kind":"answer_to_pending_view"')), 'the answer did not arrive as the Bot\'s next message')
})

// A display-only view just under the byte limit lives on the recorded call; re-reading
// the part brings it back with its arguments.
await step('Writer shows a view just under the byte limit', () => send(botNamed('Writer').id, '大视图'), (_value, calls) => {
  return expect(calls.some(call => (call.out ?? []).some(block => block.type === 'tool_use' && block.name === 'show_view')), 'Writer did not call show_view')
})
await step('the big view survives a re-read of the part', () => api('chat', { botId: botNamed('Writer').id }), (page) => {
  const found = (page?.items ?? []).find(item => item.kind === 'view' && item.title === 'A long note')
  return expect(found !== undefined, `no view card in the part (${JSON.stringify(page?.items?.length)})`)
    ?? expect(found.view?.children?.length === 4 && found.view.children.every(node => node.type === 'text' && node.text === 'x'.repeat(1900)), 'the view came back without its complete blueprint')
})

await step('user creates Coder, who keeps the default model', () => api('create-bot', { name: 'Coder', role: 'Engineer', instructions: 'Write code.' }), (bot) => {
  const coder = botNamed('Coder')
  return expect(coder && coder.id === bot.id && coder.role === 'Engineer', 'Coder not saved as asked')
    ?? expect(typeof coder.model === 'string' && coder.model.includes('/'), `Coder has no model of its own: ${coder.model}`)
    ?? expect(!Object.values(state().bots).some(entry => 'lab' in entry), 'a Bot still has a lab')
})

await step('Chief creates a group', () => send(chief().id, '建群 研发群: Writer, Coder'), () => {
  const room = roomNamed('研发群')
  if (!room) return 'no group 研发群'
  const names = room.members.map(id => state().bots[id]?.name).sort()
  return expect(names.includes('Writer') && names.includes('Coder'), `members ${names}`)
})

await step('user talks in the group', () => send(roomNamed('研发群').id, '大家好'), () => {
  const log = roomNamed('研发群').log ?? []
  return expect(log.some(line => line.who === 'User' && line.text === '大家好'), 'no user line')
    ?? expect(log.some(line => line.who !== 'User' && line.kind === undefined), 'no Bot answered')
})

await step('admin calls everyone', () => send(roomNamed('研发群').id, '讨论'), () => {
  const log = roomNamed('研发群').log ?? []
  const at = log.findLastIndex(line => line.who === 'User' && line.text === '讨论')
  const answers = log.slice(at + 1).filter(line => line.who !== 'User' && line.kind === undefined)
  return expect(answers.length >= 2, `expected at least two answers, got ${answers.length}`)
})

await step('Chief posts to the group', () => send(chief().id, '群发 研发群: 今天下午开会'), () => {
  const log = roomNamed('研发群').log ?? []
  return expect(log.some(line => line.who === 'Chief' && line.text.includes('今天下午开会')), 'post missing from the group log')
})

await step('Chief sets the group notice', () => send(chief().id, '改群 研发群 公告: 周五交付'), () => expect(roomNamed('研发群').notice === '周五交付', 'notice not set'))

await step('Chief reads the group', () => send(chief().id, '看群 研发群'), (_value, calls) => expect(saidText(calls, /^群里最近/), 'no read_group_chat answer'))

// Group memory: what the group keeps stays in the group.
const groupFact = '研发群的产物放在 out 目录'
const memoryFile = (...path) => {
  try { return readFileSync(join(HOME, 'bot', 'memory', ...path, 'MEMORY.md'), 'utf8') } catch { return '' }
}
await step('the group keeps what the user asks it to remember, in the group memory only', () => send(roomNamed('研发群').id, `记住 ${groupFact}`), () => {
  const room = roomNamed('研发群')
  const elsewhere = [['team'], ...room.members.map(id => ['bots', id])].filter(path => memoryFile(...path).includes(groupFact))
  return expect(memoryFile('groups', room.id).includes(groupFact), 'not in the group memory')
    ?? expect(elsewhere.length === 0, `also in ${elsewhere.map(path => path.join('/')).join(', ')}`)
})
await step('the group memory panel shows it', () => api('memory-view', { roomId: roomNamed('研发群').id }), view => expect(view.entries.some(entry => entry.scope === 'group' && entry.text === groupFact), 'not in the panel'))
await step('members recall it in the group', () => send(roomNamed('研发群').id, '回忆 out'), (_value, calls) => expect(saidText(calls, new RegExp(`记忆里有：[\\s\\S]*\\[group · MEMORY\\.md\\] ${groupFact}`)), 'no member found it'))
await step('a member\'s own chat does not read it', () => send(botNamed('Writer').id, '回忆 out'), (_value, calls) => expect(saidText(calls, /记忆里有：\nNothing in your memory and the team memory mentions "out"/), 'Writer\'s own chat found it'))
await step('a Bot outside the group does not read it', async () => {
  // A message sent before the new Bot's kickoff turn starts runs first, before its
  // session has the memory tools; wait for the kickoff's model call to land.
  const mark = mockLog().length
  const outsider = await api('create-bot', { name: 'Outsider', role: 'Tester', instructions: 'Test.' })
  for (const deadline = Date.now() + STEP_TIMEOUT_MS; Date.now() < deadline; await sleep(200)) {
    if (mockLog().slice(mark).some(entry => String(entry.first).includes('just created you'))) break
  }
  await settle()
  return send(outsider.id, '回忆 out')
}, (_value, calls) => expect(saidText(calls, /记忆里有：\nNothing in your memory and the team memory mentions "out"/), 'Outsider found it'))
await step('delete Outsider', () => api('delete-bot', { id: botNamed('Outsider').id }), () => expect(botNamed('Outsider') === undefined, 'Outsider still there'))

for (const round of [1, 2, 3]) {
  await step(`Writer writes long reply ${round}`, () => send(botNamed('Writer').id, `长文 30 第${round}篇`), round < 3 ? undefined : () => {
    const writer = botNamed('Writer')
    return expect((writer.segments ?? []).length >= 1 && writer.sessionId !== writer.id, 'Writer did not switch to a new part')
  })
}

await step('Writer searches its own chat across parts', () => send(botNamed('Writer').id, '查记录 长文'), (_value, calls) => expect(saidText(calls, /共 \d+ 段/), 'read_own_chat did not span parts'))

// `earlier` pages backwards from the part the chat shows now.
await step('earlier part pages load', () => api('earlier', { sessionId: botNamed('Writer').sessionId }), page => expect(Array.isArray(page?.items) && page.items.some(item => item.kind === 'user'), `no user lines in the part before (${JSON.stringify(page).slice(0, 80)})`))
await step('the big view survives the switch to an earlier part', async () => {
  let cursor
  do {
    const page = await api('earlier', { sessionId: botNamed('Writer').sessionId, cursor })
    const found = page.items.find(item => item.kind === 'view' && item.title === 'A long note')
    if (found) return found
    cursor = page.cursor
  } while (cursor)
}, found => expect(found?.view?.children?.length === 4 && found.view.children.every(node => node.type === 'text' && node.text === 'x'.repeat(1900)), 'the earlier part lost the view blueprint'))

// Work still under way (the mock steward reads 阶段未完 in the latest user message): the
// part is condensed in place with DS Bot's checkpoint, not switched, and the condensed
// messages stay searchable. Then work that reaches a stopping point switches again.
const writerParts = () => (botNamed('Writer').segments ?? []).length
const partsBeforeWork = writerParts()
const workMark = mockLog().length
// The size has a window set by the prompt: the first round must carry the part past the
// check line, while the turn condensing keeps whole, with the prompt, tools and workspace
// instructions, stays under it. With CONTEXT_WINDOW=100000 and CHECK_RATIO=0.45 the check
// line is 41,400 tokens. At 19k the passing run's mock log showed round 1 at 35,107
// tokens, the first checkpoint at 42,426, round 2 at 39,239, round 3 at 45,614 and the
// second checkpoint at 52,933; both condenses stayed in place. #94's tool descriptions
// added 964 characters (~241 tokens) to every prompt, so a change in tool text must move
// this size. #98's Main-only tools do not enter this Bot's prompt; the two first work
// orders do add chat context, so a change in their text must move it too.
for (const round of [1, 2, 3]) {
  await step(`Writer keeps working ${round}`, () => send(botNamed('Writer').id, `长文 19 阶段未完 第${round}节`))
}
await step('Writer condensed in place, not switched', () => api('state'), () => {
  const calls = mockLog().slice(workMark)
  return expect(saidText(calls, /"action":"compact"/), 'the steward did not say compact')
    ?? expect(saidText(calls, /checkpoint 提示词/), 'no checkpoint was written')
    ?? expect(!saidText(calls, /backend 提示词/), 'the backend\'s own summary ran for a Bot')
    ?? expect(writerParts() === partsBeforeWork, `Writer switched (${partsBeforeWork} -> ${writerParts()} earlier parts)`)
})
await step('Writer finds a condensed message', () => send(botNamed('Writer').id, '查记录 阶段未完 第1节'), (_value, calls) => expect(saidText(calls, /聊过 [1-9]\d* 条.*第1节/), 'read_own_chat lost the condensed message'))
const wrapMark = mockLog().length
for (const round of [1, 2, 3, 4]) {
  await step(`Writer wraps up ${round}`, () => send(botNamed('Writer').id, `长文 30 收尾 第${round}节`), round < 4 ? undefined : () => {
    const calls = mockLog().slice(wrapMark)
    return expect(saidText(calls, /"action":"switch"/), 'the steward did not say switch')
      ?? expect(writerParts() > partsBeforeWork, 'Writer did not move on after the work was done')
  })
}

await step('exchange log between Chief and Writer', () => api('exchange', { a: chief().id, b: botNamed('Writer').id }), entries => expect(entries.length >= 2, `got ${entries.length}`))

// Writer hands Chief's work on to Coder and waits, and the team view shows it; Coder's
// result goes up to Chief with Writer's answer.
await step('Writer waits for the work it handed on, then answers with it', async () => {
  await send(chief().id, '转告 Writer: 转告 Coder: 慢慢做 3')
  const writer = botNamed('Writer').id
  for (const deadline = Date.now() + STEP_TIMEOUT_MS; Date.now() < deadline; await sleep(200)) {
    const { activity = {}, work = {} } = await api('state')
    if (activity[writer] === 'waiting') return work.waiting?.[writer]
  }
  return undefined
}, async (waiting, calls) => {
  const entries = await api('exchange', { a: chief().id, b: botNamed('Writer').id })
  return expect(waiting?.bots?.includes(botNamed('Coder').id) && waiting.for.includes(chief().id), `Writer did not show that it waits for Coder (${JSON.stringify(waiting)})`)
    ?? expect(saidText(calls, /^Coder 交回了，我把结果交给 Chief/), 'Writer did not go on when Coder answered')
    ?? expect(entries.some(entry => entry.role === 'reply' && entry.from === botNamed('Writer').id && String(entry.text).includes('[Handed back to Writer for this work]')), 'Chief did not get Coder\'s result with Writer\'s answer')
})

await step('update Writer', () => api('update-bot', { id: botNamed('Writer').id, role: 'Copywriter', instructions: 'Write the copy.' }), () => {
  const writer = botNamed('Writer')
  return expect(writer.role === 'Copywriter' && writer.instructions === 'Write the copy.', 'update not saved')
})

// dsh keeps each Session under a folder named after its cwd. A change of working folder
// moves the Bot's own chat on to a fresh part made there; the fresh part then stays put.
// The native realpath is the one DS Bot saves; on Windows the JS one keeps 8.3 short names.
const project = realpathSync.native(mkdtempSync(join(tmpdir(), 'ds-bot-smoke-folder-')))
const folderOf = sessionId => readdirSync(join(HOME, 'sessions')).find(dir => existsSync(join(HOME, 'sessions', dir, sessionId)))
const coderParts = () => (botNamed('Coder').segments ?? []).length
const partsBeforeFolder = coderParts()
await step('Coder works in a folder of its own', () => api('update-bot', { id: botNamed('Coder').id, workDir: project }), () => {
  const coder = botNamed('Coder')
  return expect(coder.workDir === project, `folder not saved (${coder.workDir})`)
    ?? expect(coderParts() === partsBeforeFolder + 1, `Coder has ${coderParts()} earlier parts, not ${partsBeforeFolder + 1}`)
    ?? expect(folderOf(coder.sessionId)?.includes(basename(project)), `Coder's chat is under ${folderOf(coder.sessionId)}`)
})
await step('Coder answers from its folder', () => send(botNamed('Coder').id, '你好'), () => expect(coderParts() === partsBeforeFolder + 1, 'Coder moved on again'))
await step('Coder goes back to the team workspace', () => api('update-bot', { id: botNamed('Coder').id, workDir: '' }), () => {
  const coder = botNamed('Coder')
  return expect(coder.workDir === undefined, 'folder not cleared')
    ?? expect(folderOf(coder.sessionId)?.endsWith('-bot-workspace--'), `Coder's chat is under ${folderOf(coder.sessionId)}`)
})
rmSync(project, { recursive: true, force: true })

await step('pin Coder', () => api('set-flags', { id: botNamed('Coder').id, pinned: true }), () => expect(botNamed('Coder').pinned === true, 'not pinned'))

await step('make Coder a Main Bot and back', async () => {
  await api('set-main', { id: botNamed('Coder').id, main: true })
  const all = state().mainBotIds.length
  await api('set-main', { id: botNamed('Coder').id, main: false })
  return all
}, all => expect(all === 3 && state().mainBotIds.length === 2, `main counts ${all}, ${state().mainBotIds.length}`))

await step('duplicate Coder', () => api('duplicate-bot', { id: botNamed('Coder').id }), copy => expect(copy && state().bots[copy.id] && copy.id !== botNamed('Coder').id, 'no copy'))

await step('set prefs', () => api('set-prefs', { theme: 'dark', accent: '#336699' }), () => expect(state().prefs.theme === 'dark' && state().prefs.accent === '#336699', 'prefs not saved'))

const devRoomId = roomNamed('研发群')?.id
await step('delete the group', () => api('delete-room', { id: devRoomId }), () => expect(Object.keys(state().rooms).length === 0, 'group still there')
  ?? expect(memoryFile('groups', devRoomId) === '', 'the group memory is still in place')
  ?? expect(readdirSync(join(HOME, 'bot', 'memory', 'archive')).some(entry => entry.startsWith(`group-${devRoomId}`)), 'the group memory is not in the archive'))

await step('delete the copy', async () => {
  const copy = Object.values(state().bots).find(bot => bot.name !== 'Coder' && bot.name.startsWith('Coder'))
  if (!copy) throw new Error('no copy to delete')
  await api('delete-bot', { id: copy.id })
  return copy.id
}, id => expect(state().bots[id] === undefined, 'copy still there'))

// The mock answers 查能力 with the mcp__ tools and catalog skills it sees in the request.
const echoName = 'smoke-echo'
const skillName = 'smoke-guide'
const skillDescription = 'Smoke test skill'
const echoServer = join(ROOT, 'ds-bot', 'dev', 'mcp-echo-server.mjs')
const sees = `工具 mcp__${echoName}__echo；技能 ${skillName}（${skillDescription}）`
const seesNothing = '工具 无；技能 无'
const reportOf = (calls, bot) => calls.flatMap(call => call.out ?? []).find(block => block.type === 'text' && block.text.startsWith(`${bot} 能力：`))?.text
const attach = (bot, name, attached) => api('bot-capability', { botId: bot.id, name, attached })
const extensionsOf = async bot => (await api('bot-runtime', { botId: bot.id, sessionId: bot.sessionId ?? bot.id })).extensions
await api('capability-save', { name: echoName, kind: 'mcp', description: 'Smoke test echo server', transport: 'stdio', command: process.execPath, args: [echoServer], env: {} })
await api('capability-save', { name: skillName, kind: 'skill', description: skillDescription, content: 'Use this skill when asked about capability smoke checks.' })
await attach(chief(), echoName, true)
await attach(chief(), skillName, true)

await step('Chief sees its attached MCP and skill', () => send(chief().id, '查能力 smoke'), async (_value, calls) => {
  const report = reportOf(calls, 'Chief')
  const echo = (await extensionsOf(chief())).find(item => item.id === echoName && item.kind === 'mcp')
  return expect(report?.endsWith(sees), `Chief reported ${report}`)
    ?? expect(echo?.observations.authorization.value === 'allowed', 'the runtime did not record the stdio MCP approval')
    ?? expect(echo?.observations.initialConnected.value === true, 'initial MCP connection was not observed')
    ?? expect(echo?.observations.liveness.status === 'unavailable', 'the pinned MCP client cannot establish current liveness')
})

const capabilityRoom = await api('create-room', { name: 'Capability smoke', members: [chief().id, botNamed('Coder').id], admin: chief().id })
await step('Chief first group turn sees its attached MCP and skill', () => send(capabilityRoom.id, '查能力 smoke'), (_value, calls) => {
  const report = reportOf(calls, 'Chief')
  return expect(report?.endsWith(sees), `Chief reported ${report} in the group`)
})

await step('Coder does not inherit Chief capabilities', () => send(botNamed('Coder').id, '查能力 smoke'), (_value, calls) => {
  const report = reportOf(calls, 'Coder')
  return expect(report?.endsWith(seesNothing), `Coder reported ${report}`)
})

await attach(chief(), echoName, false)
await attach(chief(), skillName, false)
await step('detached capabilities disappear from Chief', () => send(chief().id, '查能力 smoke'), async (_value, calls) => {
  const report = reportOf(calls, 'Chief')
  return expect(report?.endsWith(seesNothing), `Chief reported ${report}`)
    ?? expect(!(await extensionsOf(chief())).some(item => item.id === echoName), 'the detached MCP still appears in the runtime view')
})

const brokenName = 'smoke-failed-mcp'
await api('capability-save', { name: brokenName, kind: 'mcp', transport: 'stdio', command: process.execPath, args: ['-e', 'process.exit(1)'] })
await attach(chief(), brokenName, true)
await step('a failed MCP mount reports failure without giving the model its tools', () => send(chief().id, '查能力 smoke'), async (_value, calls) => {
  const failure = (await extensionsOf(chief())).find(item => item.id === brokenName)
  return expect(reportOf(calls, 'Chief')?.endsWith(seesNothing), 'failed MCP tools reached the model')
    ?? expect(failure?.observations.initialConnected.value === false, 'failed initialization was not observed')
    ?? expect(failure?.observations.liveness.value === 'failed', 'the runtime failed to expose the transport error')
})
await api('capability-delete', { name: brokenName })
await step('uninstalling the failed MCP clears its runtime status', () => send(chief().id, '查能力 smoke'), async (_value, calls) => {
  return expect(reportOf(calls, 'Chief')?.endsWith(seesNothing), 'uninstalled MCP tools reached the model')
    ?? expect(!(await extensionsOf(chief())).some(item => item.id === brokenName), 'the uninstalled MCP still appears in the runtime view')
})

await step('Chief runs a background task forked from its own chat and receives the report', async () => {
  const fgBefore = chief().sessionId ?? chief().id
  await send(chief().id, '调用 task_start {"title":"后台冒烟","brief":"检查上下文并回报"}')
  const deadline = Date.now() + 25_000
  let task
  while (Date.now() < deadline) {
    const view = await api('state')
    const chiefView = view.bots?.find(item => item.id === chief().id)
    task = (chiefView?.tasks ?? []).find(item => item.title === '后台冒烟')
    if (task?.status === 'completed') break
    await sleep(300)
  }
  await settle()
  const fgAfter = chief().sessionId ?? chief().id
  const page = task === undefined ? null : await api('bot-task-read', { botId: chief().id, taskId: task.id })
  const swapBlocked = task === undefined ? false : await api('bot-open-part', { botId: chief().id, sessionId: task.sessionId }).then(() => false, () => true)
  return { task, page, swapBlocked, switched: fgAfter !== fgBefore }
}, ({ task, page, swapBlocked, switched }, calls) => {
  const outputs = calls.flatMap(call => call.out ?? []).filter(block => block.type === 'text').map(block => block.text)
  const taskLine = outputs.find(line => line.includes('后台任务已完成，共继承'))
  const inherited = Number(/共继承 (\d+) 条消息/.exec(taskLine ?? '')?.[1] ?? 0)
  const fgReport = outputs.find(line => line.includes('已收到后台任务汇报'))
  // Measured on this branch: a chat that stays in its part hands the fork its full
  // conversation (7 messages); a part that switches during the step hands only its
  // handoff note plus the brief (3). Do not lower the floor for the unswitched case:
  // an unconditional 3 would accept a fork that lost the conversation.
  const floor = switched ? 3 : 6
  return expect(
    task?.status === 'completed'
      && inherited >= floor
      && fgReport !== undefined
      && page?.sessionId === task.sessionId
      && swapBlocked === true,
    `task=${JSON.stringify(task)} inherited=${inherited} floor=${floor} switched=${switched} fgReport=${fgReport} page=${page?.sessionId} swapBlocked=${swapBlocked}`,
  )
})

await step('explicit move-to-background moves busy foreground into a task and reports back', async () => {
  const oldSid = chief().sessionId ?? chief().id
  const callsBefore = mockLog().length
  await send(chief().id, '慢活 4')
  // Wait until list_bots tool call has been issued (toolCount >= 1) and second model call is in flight.
  const busyDeadline = Date.now() + 10_000
  while (Date.now() < busyDeadline) {
    if (mockLog().length > callsBefore) break
    await sleep(100)
  }
  await sleep(300)
  // User explicitly moves Chief's busy turn to background, then chats freely on the new foreground.
  const moved = await api('bot-move-to-background', { botId: chief().id, sessionId: oldSid })
  await send(chief().id, '前台新问题')
  const newSid = moved?.sessionId ?? (chief().sessionId ?? chief().id)
  const deadline = Date.now() + 25_000
  let movedTask
  while (Date.now() < deadline) {
    const view = await api('state')
    const chiefView = view.bots?.find(item => item.id === chief().id)
    movedTask = (chiefView?.tasks ?? []).find(item => item.sessionId === oldSid)
    if (movedTask?.status === 'completed') break
    await sleep(300)
  }
  await settle()
  return { oldSid, newSid, moved, movedTask }
}, ({ oldSid, newSid, moved, movedTask }, calls) => {
  const outputs = calls.flatMap(call => call.out ?? []).filter(block => block.type === 'text').map(block => block.text)
  const slowDone = outputs.find(line => line.includes('慢活已完成'))
  const fgReport = outputs.find(line => line.includes('已收到后台任务汇报') && line.includes('慢活已完成'))
  return expect(
    moved?.moved === true
      && newSid !== oldSid
      && movedTask?.origin === 'fg-handoff'
      && movedTask?.status === 'completed'
      && slowDone !== undefined
      && fgReport !== undefined,
    `oldSid=${oldSid} newSid=${newSid} moved=${JSON.stringify(moved)} movedTask=${JSON.stringify(movedTask)} slowDone=${slowDone} fgReport=${fgReport}`,
  )
})

await step('peer Bot messaging a busy Bot spawns a bot-handoff task without switching foreground', async () => {
  const beforeCount = (chief().tasks ?? []).length
  const callsBefore = mockLog().length
  await send(chief().id, '慢活 6')
  const busyDeadline = Date.now() + 10_000
  while (Date.now() < busyDeadline) {
    if (mockLog().length > callsBefore) break
    await sleep(100)
  }
  await sleep(300)
  // The foreground may have moved on to a fresh part when the long turn crossed the
  // context line. Read it after that turn started, so only the peer message is tested.
  const fgBefore = chief().sessionId ?? chief().id
  await send(botNamed('Coder').id, '转告 Chief：并行核对接口')
  const deadline = Date.now() + 25_000
  let peerTask
  while (Date.now() < deadline) {
    const view = await api('state')
    const chiefView = view.bots?.find(item => item.id === chief().id)
    peerTask = (chiefView?.tasks ?? []).slice(beforeCount).find(item => item.origin === 'bot-handoff')
    if (peerTask?.status === 'completed') break
    await sleep(300)
  }
  await settle()
  const fgAfter = chief().sessionId ?? chief().id
  const earlierParts = (chief().segments ?? []).map(segment => segment.sessionId)
  return { fgBefore, fgAfter, earlierParts, peerTask }
}, ({ fgBefore, fgAfter, earlierParts, peerTask }, calls) => {
  const outputs = calls.flatMap(call => call.out ?? []).filter(block => block.type === 'text').map(block => block.text)
  const peerReplied = outputs.some(line => line.includes('给 Coder 的回复'))
  // A full context may move the chat to a fresh part; that is not the peer handoff.
  // What must not happen is the peer work taking the foreground itself.
  const contextSwitch = fgAfter !== fgBefore && earlierParts.includes(fgBefore)
  return expect(
    (fgBefore === fgAfter || contextSwitch)
      && peerTask?.origin === 'bot-handoff'
      && peerTask?.sessionId !== fgAfter
      && peerTask?.status === 'completed'
      && peerReplied,
    `fgBefore=${fgBefore} fgAfter=${fgAfter} earlier=${earlierParts.includes(fgBefore)} peerTask=${JSON.stringify(peerTask)} peerReplied=${peerReplied}`,
  )
})

await step('group member runs a background task in a group chat and reports back to the group', async () => {
  await send(capabilityRoom.id, '@Coder 调用 task_start {"title":"群后台冒烟","brief":"检查群上下文并回报"}')
  const deadline = Date.now() + 25_000
  let task
  while (Date.now() < deadline) {
    const view = await api('state')
    const coderView = view.bots?.find(item => item.id === botNamed('Coder').id)
    task = (coderView?.tasks ?? []).find(item => item.title === '群后台冒烟')
    if (task?.status === 'completed') break
    await sleep(300)
  }
  await settle()
  const finalState = await api('state')
  const roomView = finalState.rooms?.find(item => item.id === capabilityRoom.id)
  const page = task === undefined ? null : await api('bot-task-read', { botId: botNamed('Coder').id, taskId: task.id })
  return { task, preview: roomView?.preview ?? '', page }
}, ({ task, preview, page }, calls) => {
  const outputs = calls.flatMap(call => call.out ?? []).filter(block => block.type === 'text').map(block => block.text)
  const taskLine = outputs.find(line => line.includes('后台任务已完成，共继承'))
  const groupReport = outputs.find(line => line.includes('已收到后台任务汇报'))
  return expect(
    task?.status === 'completed'
      && task?.roomId === capabilityRoom.id
      && taskLine !== undefined
      && groupReport !== undefined
      && preview.includes('已收到后台任务汇报')
      && page?.sessionId === task.sessionId,
    `task=${JSON.stringify(task)} taskLine=${taskLine} groupReport=${groupReport} preview=${preview} page=${page?.sessionId}`,
  )
})

// Workflows (workflow-runs.js): the Bot starts DSH's own `workflow` tool from its chat. The
// mock sends SURVEY for 跑工作流 and LONG for 跑长工作流, and answers each child agent like any
// other turn, so a run of two readers settles in about a second.
const SURVEY_SCRIPT = SURVEY.script
const workflowOrder = (name, script, phases, extra = {}) => `调用 workflow ${JSON.stringify({ script, meta: { name, description: `Smoke workflow ${name}`, phases }, ...extra })}`
const pendingWorkflow = async () => (await api('state')).work?.approvals?.find(entry => entry.tool === 'workflow')
const chiefRuns = () => api('workflow-runs', { botId: chief().id })
const chiefSession = () => chief().sessionId ?? chief().id
const runViewOf = run => api('workflow-run', { runId: run.id, sessionId: chiefSession() })
// A pending approval shows as activity, so these steps do not settle until it is answered.
async function awaitApproval() {
  const deadline = Date.now() + 20_000
  let approval
  while (Date.now() < deadline && !approval) {
    approval = await pendingWorkflow()
    if (!approval) await sleep(300)
  }
  return approval
}
async function runUntil(match, ms = 30_000) {
  const deadline = Date.now() + ms
  let found
  while (Date.now() < deadline && !found) {
    found = (await chiefRuns()).find(match)
    if (!found) await sleep(300)
  }
  return found
}
const shapeOf = view => view?.phases.map(phase => [phase.title, phase.state, phase.started, phase.settled].join(',')).join(';')
const saidLine = (calls, pattern) => calls.some(call => (call.out ?? []).some(block => block.type === 'text' && pattern.test(block.text)))

let survey
await step('a workflow the Bot starts waits for the user, then runs in the background once approved', async () => {
  await send(chief().id, '跑工作流')
  const approval = await awaitApproval()
  const waiting = { approval, live: (await api('state')).workflow ?? [], rows: state().workflow?.runs ?? [] }
  if (!approval) return { waiting }
  await api('approval-answer', { id: approval.id, choice: 'allow' })
  survey = await runUntil(run => run.name === 'smoke-survey' && run.status !== 'running')
  return { waiting, survey, view: survey ? await runViewOf(survey) : null }
}, ({ waiting, survey, view }, calls) => {
  const row = state().workflow?.runs.find(entry => entry.id === survey?.id)
  return expect(waiting.approval?.reason === 'Start the workflow "smoke-survey"', `no approval asking for the workflow: ${JSON.stringify(waiting.approval)}`)
    ?? expect(waiting.live.length === 0 && waiting.rows.length === 0, 'a run was recorded before the user agreed')
    ?? expect(survey?.status === 'completed', `the run did not complete: ${JSON.stringify(survey)}`)
    ?? expect(shapeOf(view) === 'Read,done,2,2;Write,done,0,0', `phases ${shapeOf(view)}`)
    ?? expect(view.phases[0].members.every(member => member.state === 'completed' && member.tokens > 0), 'the two readers did not settle with tokens')
    ?? expect(view.tokens === view.phases[0].members.reduce((sum, member) => sum + member.tokens, 0), `the run's tokens are ${view.tokens}`)
    ?? expect(view.log.map(line => line.text).join('|') === 'read 2 notes' && view.script === SURVEY_SCRIPT && JSON.stringify(view.args) === JSON.stringify(SURVEY.args), 'the script, its input or its log line was not kept')
    ?? expect(row?.by === 'model' && row.jobId !== undefined && row.callId === waiting.approval.callId, `index row ${JSON.stringify(row)}`)
    ?? expect(saidLine(calls, /工作流已经在后台跑了。/) && saidLine(calls, /^工作流跑完了：completed。$/), 'the Bot did not report the start and the finish')
})

await step('a workflow asked for in the foreground is refused with the way to retry, and nothing runs', () => send(chief().id, workflowOrder('smoke-fg', 'return 1', [{ title: 'Read' }])), async (_value, calls) => {
  const approvals = (await api('state')).work.approvals.filter(entry => entry.tool === 'workflow')
  return expect(saidLine(calls, /工作流没启动：[\s\S]*run_in_background: true/), 'the Bot was not told to start the workflow in the background')
    ?? expect(approvals.length === 0 && !(await chiefRuns()).some(run => run.name === 'smoke-fg'), 'a refused start left an approval or a run')
})

await step('the user stops a running workflow: the chat stayed free and a stopped chat turn left it alone, and what finished stays', async () => {
  await send(chief().id, '跑长工作流')
  const approval = await awaitApproval()
  if (!approval) return { approval }
  await api('approval-answer', { id: approval.id, choice: 'allow' })
  const running = await runUntil(run => run.name === 'smoke-long' && run.agents >= 3)
  const chatSession = chief().sessionId
  if (chatSession === undefined) throw new Error('Chief has no chat Session id, so its chat request cannot be told from a child call')
  const callsBefore = mockLog().length
  await send(chief().id, '想想')
  // The mock writes a request to its log when it arrives, before it answers. Wait for
  // Chief's own chat request, not for the reply text: a workflow child names its own
  // Session, and its prompt embeds the workspace instructions, whose word "thinking"
  // makes the mock answer 想了一下 too. The old text match passed on child noise and
  // raced the run's next member (see docs/dev/smoke.md).
  const chatDeadline = Date.now() + 15_000
  let replied
  while (Date.now() < chatDeadline && replied === undefined) {
    replied = mockLog().slice(callsBefore).find(call => call.session === chatSession && String(call.last).includes('想想'))
    if (replied === undefined) await sleep(200)
  }
  const during = running === undefined ? undefined : (await chiefRuns()).find(run => run.id === running.id)
  // Stopping the chat's own turn leaves the run to its job: a turn that is going is cut,
  // and the run goes on counting its steps.
  await send(chief().id, '慢慢说')
  const slowBefore = mockLog().length
  const slowDeadline = Date.now() + 15_000
  while (Date.now() < slowDeadline && mockLog().length === slowBefore) await sleep(100)
  await sleep(300)
  const turnStopped = await api('stop-chat', { botId: chief().id })
  const kept = running === undefined || during === undefined ? undefined : await runUntil(run => run.id === running.id && run.agents >= during.agents + 2, 20_000)
  // What settled since the chat's turn was cut has to have settled on its own: a subagent
  // that was killed along with the turn shows as failed or cancelled.
  const keptView = kept === undefined ? null : await runViewOf(kept)
  const stopped = running === undefined ? null : await api('workflow-run-cancel', { runId: running.id }).catch(error => ({ error: error.message }))
  const settled = running === undefined ? undefined : await runUntil(run => run.id === running.id && run.status !== 'running')
  const again = settled === undefined ? '' : await api('workflow-run-cancel', { runId: settled.id }).then(() => '', error => error.message)
  return { running, replied: replied === undefined ? undefined : { session: replied.session, last: replied.last }, chatSession, during, turnStopped, kept, cut: (keptView?.phases ?? []).flatMap(phase => phase.members).filter(member => member.state === 'cancelled' || member.state === 'failed').length, stopped, settled, again, view: settled ? await runViewOf(settled) : null }
}, ({ running, replied, chatSession, during, turnStopped, kept, cut, stopped, settled, again, view }) => {
  const members = view?.phases[0].members ?? []
  return expect(running?.status === 'running', `the long run was not going: ${JSON.stringify(running)}`)
    ?? expect(replied !== undefined && during?.status === 'running', `the chat did not answer while the workflow was still going: waited for Session ${JSON.stringify(chatSession)}, matched ${JSON.stringify(replied)}, run ${JSON.stringify(during?.status)}`)
    ?? expect(turnStopped === true, `stopping the chat's turn answered ${JSON.stringify(turnStopped)}`)
    ?? expect(kept?.status === 'running' && kept.agents >= during.agents + 2, `the run did not go on after the chat's turn was stopped: ${JSON.stringify(kept)}`)
    ?? expect(cut === 0, `stopping the chat's turn cut ${cut} subagents of the workflow`)
    ?? expect(stopped?.id === running.id, `stopping answered ${JSON.stringify(stopped)}`)
    ?? expect(settled?.status === 'cancelled', `the stopped run is ${JSON.stringify(settled)}`)
    ?? expect(shapeOf(view).startsWith('Steps,interrupted,') && members.length >= 3 && members.every(member => member.state === 'completed' || member.state === 'cancelled') && members.some(member => member.state === 'completed'), `what finished did not stay: ${JSON.stringify(members.map(member => [member.label, member.state]))}`)
    ?? expect(/already ended/.test(again), `stopping twice answered ${again}`)
})

await step('running a finished workflow again starts the same script without asking', async () => {
  const started = await api('workflow-run-again', { runId: survey.id, sessionId: chiefSession() })
  const asked = (await api('state')).work.approvals.filter(entry => entry.tool === 'workflow').length
  const settled = await runUntil(run => run.id === started.id && run.status !== 'running')
  return { started, asked, settled, view: settled ? await runViewOf(settled) : null }
}, ({ started, asked, settled, view }) => {
  const row = state().workflow.runs.find(entry => entry.id === started?.id)
  return expect(started?.id !== undefined && started.id !== survey.id, `no new run: ${JSON.stringify(started)}`)
    ?? expect(asked === 0, 'the rerun asked for approval')
    ?? expect(settled?.status === 'completed' && shapeOf(view) === 'Read,done,2,2;Write,done,0,0', `the rerun did not complete: ${JSON.stringify(settled)}`)
    ?? expect(view.script === SURVEY_SCRIPT && JSON.stringify(view.args) === JSON.stringify(SURVEY.args), 'the rerun did not reuse the script and its input')
    ?? expect(row?.by === 'user', `index row ${JSON.stringify(row)}`)
})

const workflowFile = join(HOME, 'bot', 'workflows', 'smoke-survey.wf.js')
await step('a run is saved as a workflow file that runs again and goes away when removed', async () => {
  const saved = await api('workflow-run-save', { runId: survey.id, sessionId: chiefSession(), name: 'Smoke survey', description: 'Read two notes' })
  const clash = await api('workflow-run-save', { runId: survey.id, sessionId: chiefSession(), name: 'Smoke survey' })
  const listed = await api('workflow-definitions')
  const started = await api('workflow-run-again', { definitionId: 'smoke-survey', botId: chief().id })
  const settled = await runUntil(run => run.id === started.id && run.status !== 'running')
  const file = existsSync(workflowFile) ? readFileSync(workflowFile, 'utf8') : null
  const removed = await api('workflow-definition-remove', { id: 'smoke-survey' })
  const gone = await api('workflow-definition-remove', { id: 'smoke-survey' }).then(() => 'removed', error => error.message)
  return { saved, clash, listed, settled, file, removed, gone, exists: existsSync(workflowFile) }
}, ({ saved, clash, listed, settled, file, removed, gone, exists }) => {
  const row = state().workflow.runs.find(entry => entry.id === settled?.id)
  return expect(saved?.saved === true && saved.definition?.id === 'smoke-survey', `save ${JSON.stringify(saved)}`)
    ?? expect(file?.startsWith('/* anbot-workflow') && file.includes('"name": "Smoke survey"') && file.includes(SURVEY_SCRIPT), `the file ${JSON.stringify(file?.slice(0, 80))}`)
    ?? expect(clash?.saved === false && clash?.exists === true, `a second save under the same name did not ask first: ${JSON.stringify(clash)}`)
    ?? expect(listed.some(item => item.id === 'smoke-survey' && item.name === 'Smoke survey'), 'the saved workflow is not listed')
    ?? expect(settled?.status === 'completed' && row?.definitionId === 'smoke-survey', `run from the file ${JSON.stringify(settled)}`)
    ?? expect(removed?.removed === true && gone !== 'removed' && exists === false, `remove ${JSON.stringify(removed)}, then ${gone}, exists ${exists}`)
})

await step('a group chat is not offered the workflow tool', () => send(capabilityRoom.id, workflowOrder('smoke-group', 'return 1', [{ title: 'Read' }], { run_in_background: true }).replace('调用', '@Chief 调用')), async (_value, calls) => {
  const called = calls.some(call => (call.out ?? []).some(block => block.type === 'tool_use' && block.name === 'workflow'))
  return expect(saidLine(calls, /The tool workflow is not in my tool list\./), 'no member said the tool is missing')
    ?? expect(!called, 'a member called workflow in a group')
    ?? expect((await api('state')).work.approvals.every(entry => entry.tool !== 'workflow'), 'a group round left a workflow approval')
})

if (outFile) writeFileSync(outFile, `${JSON.stringify(transcript, null, 2)}\n`)
console.log(failures.length === 0 ? `\nsmoke: all ${transcript.length} steps passed` : `\nsmoke: ${failures.length} failed\n${failures.join('\n')}`)
process.exit(failures.length === 0 ? 0 : 1)
