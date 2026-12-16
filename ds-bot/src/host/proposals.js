// Bot proposals (design §12, #98): a user sentence becomes a draft under `state.proposals`
// and a card in that chat; only the user's Agree creates the Bot. The card reads the
// record here, so it follows proposed → created / dropped instead of fixed text.
import { randomUUID } from 'node:crypto'
import { defineTool } from '@deepseek-ai/dsh-tools'
import { nameProblem } from '../shared/mentions.js'
import { BOT_CATEGORIES, DIRECT_CAP, directCountOf, directStateOfBot } from '../shared/left-column.js'
import { fitSkillShortlist, readSkillShortlist } from './skill-shortlist.js'
import { headOf, textOf } from './text.js'

// The same shortlist shape create_bot takes; kept here so a proposal is judged before
// a Session exists, and the create call re-checks it against the live catalog.
const SKILLS_PARAM = {
  description: 'At most 5 skills, each as { name, purpose }.',
  type: 'array',
  items: {
    type: 'object',
    additionalProperties: false,
    properties: {
      name: { type: 'string', required: true, description: 'Skill name as the catalog lists it' },
      purpose: { type: 'string', required: true, description: 'One line saying when to use it' },
    },
  },
}

export const PROPOSALS_MAX = 200
// Records are small but can carry a full job contract; keep the index bounded in bytes
// as well as count so state.json does not grow without limit.
export const PROPOSALS_BYTES_MAX = 2 * 1024 * 1024
export const PROPOSAL_STATES = Object.freeze(['proposed', 'created', 'dropped'])
export const PROPOSAL_TEXT_MAX = 2000
export const PROPOSAL_TASK_TEXT_MAX = 1000
export const PROPOSAL_NAME_MAX = 40
// The labels a revision's `changes` uses, as the confirmed prototype's card names them.
const CHANGE_FIELD = {
  name: 'Name', does: 'Does', not: 'Does not', leadId: 'Lead', model: 'Its model',
  skills: 'Skills', done: 'What counts as done', why: 'Why', firstTasks: 'First two tasks',
  ask: 'Yours to decide', engine: 'Runs on', category: 'Its category',
}

const output = { schema: { type: 'string' }, render: (_args, value) => [{ type: 'text', text: String(value) }] }
const refusal = message => Object.assign(new Error(message), { proposalRefusal: true })

const textField = (value, field, max = PROPOSAL_TEXT_MAX) => {
  if (typeof value !== 'string' || value.trim() === '') throw refusal(`${field} is empty`)
  const text = value.trim()
  if (text.length > max) throw refusal(`${field} is longer than ${max} characters`)
  return text
}

const cleanName = value => {
  const name = textField(value, 'name', PROPOSAL_NAME_MAX)
  const problem = nameProblem(name)
  if (problem !== undefined) throw refusal(problem)
  return name
}

const cleanFirstTasks = value => {
  if (!Array.isArray(value) || value.length !== 2) throw refusal('first_tasks must be exactly two work orders, each with task, done and evidence')
  return value.map((entry, index) => {
    if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) throw refusal(`first_tasks[${index}] must be an object with task, done and evidence`)
    return {
      task: textField(entry.task, `first_tasks[${index}].task`, PROPOSAL_TASK_TEXT_MAX),
      done: textField(entry.done, `first_tasks[${index}].done`, PROPOSAL_TASK_TEXT_MAX),
      evidence: textField(entry.evidence, `first_tasks[${index}].evidence`, PROPOSAL_TASK_TEXT_MAX),
    }
  })
}

const cleanAsk = value => {
  if (value === null) return null
  if (value === undefined) return undefined
  if (typeof value !== 'object' || Array.isArray(value)) throw refusal('ask must be one { what, value } question')
  return { what: textField(value.what, 'ask.what'), value: textField(value.value, 'ask.value') }
}

const cleanSkills = value => {
  if (value === undefined || value === null) return undefined
  const list = readSkillShortlist(value)
  const fitted = fitSkillShortlist(list)
  return fitted.list
}

const cleanEngine = value => {
  if (value === undefined) return undefined
  if (value !== 'model' && value !== 'local') throw refusal('engine must be model or local')
  return value
}

const display = value => {
  if (value === undefined || value === null || value === '') return '—'
  if (typeof value === 'string') return value
  if (Array.isArray(value) && value.every(entry => typeof entry === 'string')) return value.length === 0 ? '—' : value.join(', ')
  if (Array.isArray(value)) return value.map(entry => entry?.task ?? JSON.stringify(entry)).join('; ')
  if (typeof value === 'object') return value.what === undefined ? JSON.stringify(value) : `${value.what}: ${value.value}`
  return String(value)
}

// The Bot a proposal would create: schema-like fields for the card and the create call.
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)

// The user sentence this proposal came from, read from the chat's events; '' when the
// Session is not readable (tests and older hosts).
function userSaid(exec) {
  try {
    const events = exec.agent?.session?.snapshotEvents?.() ?? []
    for (let index = events.length - 1; index >= 0; index -= 1) {
      const event = events[index]
      if (event?.type !== 'user/message' || event.data?.source?.kind !== 'user') continue
      const said = textOf(event.data.content).trim()
      if (said !== '') return said.slice(0, PROPOSAL_TEXT_MAX)
    }
  } catch { /* the Session is not readable; the card keeps an empty sentence */ }
  return ''
}

export function isNewBot(state, botId) {
  const bot = state?.bots?.[botId]
  if (bot?.createdVia !== 'proposal') return false
  const goals = []
  for (const room of Object.values(state.rooms ?? {})) {
    if (room?.goal !== undefined) goals.push(room.goal)
    if (Array.isArray(room?.pastGoals)) goals.push(...room.pastGoals)
  }
  for (const entry of Object.values(state.bots ?? {})) {
    if (Array.isArray(entry?.goals)) goals.push(...entry.goals)
  }
  return !goals.some(goal => Array.isArray(goal?.stages)
    && goal.stages.some(stage => Array.isArray(stage?.tasks) && stage.tasks.some(task => task?.botId === botId)))
}

export function install(rt) {
  const { state } = rt

  const anbotId = () => state.mainBotIds[0]
  const ownProposal = id => rt.own(state.proposals, id)
  const proposals = () => (state.proposals ??= {})

  // The name a proposal may take. An archived Bot keeps its record and its name in
  // `state.bots`, the same way `botNameTaken` / `findBot` see it, so it still counts.
  const nameTaken = (name, exceptId) => Object.values(state.bots ?? {}).some(bot => bot?.id !== exceptId && bot?.name === name)

  const leadById = (ref) => {
    const raw = String(ref ?? '').trim()
    if (raw === '') throw refusal('lead_id is required: the Main Bot that will own the new Bot')
    const mainIds = state.mainBotIds ?? []
    const direct = mainIds.includes(raw) ? raw : undefined
    const named = direct === undefined ? rt.findBot(raw) : undefined
    const id = direct ?? named?.id
    if (id === undefined || !mainIds.includes(id)) {
      throw refusal(`No Main Bot is called "${raw}". A new lead cannot be created in the same proposal as a professional Bot; propose the lead in its own request first.`)
    }
    return id
  }

  // The host-checkable part of design §12.5 and §10.2: Anbot-direct Bots need a research
  // or thinking category and room under the cap; another lead owns the rest.
  const checkDirect = (candidate) => {
    if (candidate.leadId !== anbotId()) {
      delete candidate.category
      return
    }
    const category = BOT_CATEGORIES.includes(candidate.category) ? candidate.category : 'industry'
    const after = directStateOfBot({ id: candidate.id ?? 'new', name: candidate.name, managers: [anbotId()], category }, state.mainBotIds)
    if (directCountOf(state) >= DIRECT_CAP) {
      throw refusal(`Anbot already leads ${DIRECT_CAP} professional Bots directly. Give ${candidate.name} a lead with lead_id, or free a slot.`)
    }
    if (!after.valid) {
      throw refusal(`Anbot only leads research and thinking Bots directly; ${candidate.name}'s fixed category is ${category}. Give it a lead with lead_id instead.`)
    }
    candidate.category = category
  }

  const checkModel = async (candidate) => {
    if (candidate.model === undefined || candidate.model === '') {
      candidate.model = undefined
      if (candidate.engine === 'local') throw refusal('A local agent needs its model ref; set model to the local agent')
      return
    }
    const local = rt.isLocalAgentRef?.(candidate.model) === true
    if (candidate.engine === 'local' && !local) throw refusal(`${candidate.model} is not a local agent; set engine model, or name the local agent`)
    if (candidate.engine !== 'local' && local) throw refusal(`${candidate.model} is a local agent; set engine local and put it in ask so the user decides`)
    try {
      candidate.model = await rt.resolveModel(candidate.model)
    } catch (error) {
      throw refusal(error.message)
    }
  }

  const checkCandidate = async (candidate) => {
    if (nameTaken(candidate.name)) throw refusal(`A Bot named ${candidate.name} is already on the team. Pick another name.`)
    await checkModel(candidate)
    checkDirect(candidate)
    if (candidate.engine === 'local' && candidate.ask === undefined) {
      throw refusal('Using a local agent is the user\'s to decide: put that one choice in ask, and agree on the card approves it')
    }
    return candidate
  }

  const baseFrom = async (args, { partial = false } = {}) => {
    const candidate = {}
    if (!partial || Object.hasOwn(args, 'name')) candidate.name = cleanName(args.name)
    if (!partial || Object.hasOwn(args, 'does')) candidate.does = textField(args.does, 'does')
    if (!partial || Object.hasOwn(args, 'not')) candidate.not = textField(args.not, 'not')
    if (!partial || Object.hasOwn(args, 'done')) candidate.done = textField(args.done, 'done')
    if (!partial || Object.hasOwn(args, 'why')) candidate.why = textField(args.why, 'why')
    if (!partial || Object.hasOwn(args, 'lead_id')) candidate.leadId = leadById(args.lead_id)
    if (!partial || Object.hasOwn(args, 'first_tasks')) candidate.firstTasks = cleanFirstTasks(args.first_tasks)
    if (!partial || Object.hasOwn(args, 'skills')) candidate.skills = cleanSkills(args.skills) ?? []
    if (!partial || Object.hasOwn(args, 'engine')) candidate.engine = cleanEngine(args.engine) ?? 'model'
    if (!partial || Object.hasOwn(args, 'ask')) {
      const ask = cleanAsk(args.ask)
      if (ask === null) delete candidate.ask
      else if (ask !== undefined) candidate.ask = ask
    }
    if (!partial || Object.hasOwn(args, 'model')) {
      if (args.model !== undefined && typeof args.model !== 'string') throw refusal('model must be a model ref')
      candidate.model = typeof args.model === 'string' ? args.model.trim() : undefined
    }
    if (!partial || Object.hasOwn(args, 'category')) {
      if (args.category !== undefined && !BOT_CATEGORIES.includes(args.category)) throw refusal('category must be research, thinking or industry')
      if (args.category !== undefined) candidate.category = args.category
    }
    return candidate
  }

  const prune = () => {
    const entries = Object.entries(proposals())
    if (entries.length === 0) return
    entries.sort((a, b) => (a[1]?.createdAt ?? 0) - (b[1]?.createdAt ?? 0))
    const cut = Math.max(0, entries.length - PROPOSALS_MAX)
    for (const [id] of entries.slice(0, cut)) delete state.proposals[id]
    let kept = entries.slice(cut)
    let bytes = JSON.stringify(Object.fromEntries(kept)).length
    while (bytes > PROPOSALS_BYTES_MAX && kept.length > 1) {
      const [id] = kept.shift()
      delete state.proposals[id]
      bytes = JSON.stringify(Object.fromEntries(kept)).length
    }
  }

  const publicRecord = record => ({ ...record, ...(Array.isArray(record.skills) ? { skills: record.skills.map(skill => ({ ...skill })) } : {}) })

  async function proposeBot(args, { sessionId, callId, said }) {
    const candidate = await baseFrom(args)
    candidate.state = 'proposed'
    candidate.changes = []
    candidate.by = anbotId()
    candidate.sessionId = sessionId
    if (callId !== undefined) candidate.callId = callId
    candidate.from = String(said ?? '').slice(0, PROPOSAL_TEXT_MAX)
    candidate.createdAt = Date.now()
    candidate.updatedAt = candidate.createdAt
    // Design §12.3: the model follows the lead unless the user names one. A local
    // agent is still the user's choice alone, so only a model-engine draft inherits.
    if (candidate.engine !== 'local' && candidate.model === undefined) {
      const lead = rt.botOf(candidate.leadId)
      const leadModel = lead?.model ?? lead?.appliedModel
      if (leadModel !== undefined && rt.isLocalAgentRef?.(leadModel) !== true) candidate.model = leadModel
    }
    await checkCandidate(candidate)
    candidate.id = `proposal-${randomUUID()}`
    proposals()[candidate.id] = candidate
    prune()
    await rt.save()
    return candidate
  }

  async function reviseProposal(id, args, { self } = {}) {
    await rt.load()
    const record = ownProposal(id)
    if (record === undefined) throw refusal('No proposal has that id; it may be older than the kept index. Propose the Bot again from the user\'s sentence.')
    if (record.state !== 'proposed') throw refusal(`Proposal ${id} is ${record.state}; only a proposed one can change.`)
    if (agreeing.has(id)) throw refusal(`Agree is creating ${record.name} right now; wait for it to finish.`)
    if (record.by !== undefined && record.by !== self) throw refusal(`Proposal ${id} was submitted by another Anbot; it is theirs to revise.`)
    const patch = await baseFrom(args, { partial: true })
    const next = { ...record, ...patch }
    next.firstTasks = patch.firstTasks ?? record.firstTasks
    next.skills = patch.skills ?? record.skills
    next.engine = patch.engine ?? record.engine
    if (Object.hasOwn(args, 'ask') && args.ask === null) next.ask = undefined
    next.id = record.id
    next.createdAt = record.createdAt
    next.sessionId = record.sessionId
    await checkCandidate(next)
    // The card shows a person and skill names, not the stored ids or JSON.
    const shown = (field, value) => {
      if (field === 'leadId') return rt.botOf(value)?.name ?? display(value)
      if (field === 'skills') return Array.isArray(value) && value.length > 0 ? value.map(skill => skill.name).join(', ') : '—'
      return display(value)
    }
    const changes = []
    for (const field of Object.keys(CHANGE_FIELD)) {
      const before = field === 'ask' ? record.ask : record[field]
      const after = field === 'ask' ? next.ask : next[field]
      if (same(before, after)) continue
      changes.push({ field: CHANGE_FIELD[field], from: shown(field, before), to: shown(field, after) })
    }
    record.name = next.name
    record.does = next.does
    record.not = next.not
    record.done = next.done
    record.why = next.why
    record.leadId = next.leadId
    record.model = next.model
    record.skills = next.skills
    record.firstTasks = next.firstTasks
    record.engine = next.engine
    record.category = next.category
    if (next.ask === undefined) delete record.ask
    else record.ask = next.ask
    delete record.conflict
    record.changes = changes
    record.updatedAt = Date.now()
    await rt.save()
    return record
  }

  const agreeing = new Map()
  async function doAgree(id) {
    await rt.load()
    const record = ownProposal(id)
    if (record === undefined) throw Object.assign(new Error('Unknown proposal'), { code: 'bot/not-found' })
    if (record.state === 'created') return record
    if (record.state !== 'proposed') throw Object.assign(new Error(`Proposal ${id} was ${record.state}; nothing was created.`), { code: 'bot/stale' })
    if (nameTaken(record.name, record.botId)) {
      record.conflict = 'name'
      record.updatedAt = Date.now()
      await rt.save()
      return record
    }
    const creator = anbotId()
    const folder = typeof record.ask?.value === 'string' && (/^[~/]/.test(record.ask.value) || /^[A-Za-z]:[\\/]/.test(record.ask.value))
      ? record.ask.value
      : undefined
    let bot
    try {
      bot = await rt.createBot({
        name: record.name,
        role: headOf(record.does, 24),
        instructions: `${record.does}\n\n${record.not}`,
        model: record.model,
        workDir: folder,
        skillShortlist: record.skills,
        spec: { domain: record.does, notResponsible: record.not, dod: record.done },
        ...(record.category === undefined ? {} : { category: record.category }),
        managers: [record.leadId],
        createdBy: creator,
        createdVia: 'proposal',
      }, creator)
    } catch (error) {
      if (/already exists/i.test(String(error?.message ?? error))) {
        record.conflict = 'name'
        record.updatedAt = Date.now()
        await rt.save()
        return record
      }
      throw error
    }
    record.state = 'created'
    record.botId = bot.id
    delete record.conflict
    record.updatedAt = Date.now()
    await rt.save()
    // The first two work orders go to the new Bot from Anbot, on the existing hand-off path.
    for (const task of Array.isArray(record.firstTasks) ? record.firstTasks : []) {
      const text = `${task.task}\n\nDone when: ${task.done}\nEvidence: ${task.evidence}`
      const exchangeId = randomUUID()
      try {
        const opened = await rt.openWork(exchangeId, { from: creator, to: bot.id, goal: text, acceptance: `${task.done}\nEvidence: ${task.evidence}` })
        await rt.deliver({ fromId: creator, toId: bot.id, text, role: 'request', exchangeId, ...(opened?.ref === undefined ? {} : { workRef: opened.ref }) })
      } catch (error) {
        // The work was opened but its request never reached the Bot: do not leave it
        // open forever with nothing to answer.
        if (error?.delivered === false) {
          await rt.dropWork?.(exchangeId).catch(dropError => rt.warn?.('ds-bot: first task of %s not withdrawn: %s', bot.name, dropError?.message ?? dropError))
        }
        rt.warn?.('ds-bot: first task for %s was not sent: %s', bot.name, error?.message ?? error)
      }
    }
    return record
  }
  async function agreeProposal(id) {
    if (agreeing.has(id)) return agreeing.get(id)
    const run = doAgree(id).finally(() => agreeing.delete(id))
    agreeing.set(id, run)
    return run
  }

  async function dropProposal(id) {
    await rt.load()
    const record = ownProposal(id)
    if (record === undefined) throw Object.assign(new Error('Unknown proposal'), { code: 'bot/not-found' })
    if (agreeing.has(id)) throw Object.assign(new Error(`Agree is creating ${record.name} right now; wait for it to finish.`), { code: 'bot/stale' })
    if (record.state === 'created') throw Object.assign(new Error(`Proposal ${id} already became ${rt.botOf(record.botId)?.name ?? 'a Bot'}; it cannot be dropped.`), { code: 'bot/stale' })
    if (record.state !== 'dropped') {
      record.state = 'dropped'
      record.updatedAt = Date.now()
      await rt.save()
    }
    return record
  }

  const proposalsView = () => Object.fromEntries(Object.entries(state.proposals ?? {}).map(([id, record]) => [id, publicRecord(record)]))
  const isNewBotNow = botId => isNewBot(state, botId)

  const ANBOT_ONLY = 'Only Anbot proposes Bots. Send the need to Anbot; it prepares the draft and the user agrees on the card.'
  const ownChatProblem = (id) => {
    if (rt.taskOwners?.has(id)) return 'A background task cannot propose a Bot; do it in your own chat with the user.'
    if (rt.groupOwners.get(id) !== undefined) return 'Propose a Bot in your own chat with the user, not in a group chat.'
    if (!rt.chatOwners.has(id)) return 'Only Bots on the team can propose Bots.'
    return undefined
  }

  rt.teamTools.push(defineTool({
    name: 'propose_bot',
    description: 'Anbot only. Draft a Bot from the user\'s one sentence and put a proposal card in this chat; only the user\'s Agree creates it. Check list_bots first: if an existing Bot can do the job, delegate instead. lead_id is the Main Bot that owns it; Anbot\'s own id makes it a direct Bot, which needs category research or thinking and room under the three-Bot cap. The user alone decides a new working folder, a local agent, a new lead, and money or outside accounts: put the first two in ask (one { what, value }), never mix a new lead into this draft, and put money or an outside account in ask too. first_tasks are the two work orders the new Bot starts with, each saying what counts as done and where the evidence comes from.',
    parameters: {
      name: { type: 'string', required: true, description: `Display name, at most ${PROPOSAL_NAME_MAX} characters; the user's name when given, else an existing preset or default` },
      does: { type: 'string', required: true, description: 'What this Bot is responsible for' },
      not: { type: 'string', required: true, description: 'What it does not do, and who does it instead' },
      lead_id: { type: 'string', required: true, description: 'Main Bot id or name that owns it, from list_bots; Anbot\'s id or name only for a direct Bot' },
      model: { type: 'string', description: 'Model ref from list_bot_models, or a local agent ref when engine is local' },
      skills: { ...SKILLS_PARAM, description: 'At most 5 skills, each as { name, purpose }' },
      done: { type: 'string', required: true, description: 'What counts as done for the job' },
      why: { type: 'string', required: true, description: 'Why this Bot and this setup; shown on the card' },
      first_tasks: {
        type: 'array',
        required: true,
        description: 'Exactly two first work orders',
        items: {
          type: 'object',
          additionalProperties: false,
          properties: {
            task: { type: 'string', required: true, description: 'What to do' },
            done: { type: 'string', required: true, description: 'What counts as done' },
            evidence: { type: 'string', required: true, description: 'Where the evidence comes from' },
          },
        },
      },
      ask: {
        type: 'object',
        additionalProperties: false,
        description: 'At most one thing that is the user\'s to decide; omit when none',
        properties: {
          what: { type: 'string', required: true, description: 'The one thing the user decides, e.g. its folder' },
          value: { type: 'string', required: true, description: 'What Anbot proposes for it' },
        },
      },
      engine: { type: 'string', enum: ['model', 'local'], description: 'model (default) or local, which must be in ask' },
      category: { type: 'string', enum: [...BOT_CATEGORIES], description: 'Only for a direct Bot: research or thinking' },
    },
    output,
    async execute(args, exec) {
      await rt.load()
      const self = rt.selfOf(exec.agent?.id)
      if (self === undefined) return 'Only Bots on the team can propose Bots.'
      if (!rt.isMain(self) || self !== anbotId()) return ANBOT_ONLY
      const problem = ownChatProblem(exec.agent.id)
      if (problem !== undefined) return problem
      try {
        const record = await proposeBot(args, { sessionId: exec.agent.id, callId: exec.callId, said: userSaid(exec) })
        return `Proposed ${record.name} under ${rt.botOf(record.leadId)?.name ?? record.leadId} as proposal ${record.id}. The card is in the chat; the Bot is created only when the user agrees.`
      } catch (error) {
        return `Not proposed: ${error.message}`
      }
    },
  }))

  rt.teamTools.push(defineTool({
    name: 'revise_bot_proposal',
    description: 'Anbot only. Change a still-proposed Bot draft from what the user said on its card. Pass only the fields that change; the host records them in the card\'s `changes`. It creates nothing: the user still agrees. Only a draft this Anbot submitted can be revised.',
    parameters: {
      id: { type: 'string', required: true, description: 'Proposal id from propose_bot or the card\'s revise message' },
      name: { type: 'string', description: 'New name' },
      does: { type: 'string', description: 'New: what it is responsible for' },
      not: { type: 'string', description: 'New: what it does not do' },
      lead_id: { type: 'string', description: 'New lead: a Main Bot id or name' },
      model: { type: 'string', description: 'New model ref' },
      skills: { ...SKILLS_PARAM, description: 'Replacement skills; an empty list means none' },
      done: { type: 'string', description: 'New: what counts as done' },
      why: { type: 'string', description: 'New reason for the card' },
      first_tasks: {
        type: 'array',
        description: 'Replacement first two work orders',
        items: {
          type: 'object',
          additionalProperties: false,
          properties: {
            task: { type: 'string', required: true },
            done: { type: 'string', required: true },
            evidence: { type: 'string', required: true },
          },
        },
      },
      ask: {
        type: 'object',
        additionalProperties: false,
        description: 'Replacement question, or null to remove it',
        properties: {
          what: { type: 'string', required: true },
          value: { type: 'string', required: true },
        },
      },
      engine: { type: 'string', enum: ['model', 'local'], description: 'New engine' },
      category: { type: 'string', enum: [...BOT_CATEGORIES], description: 'New fixed category, direct only' },
    },
    output,
    async execute(args, exec) {
      await rt.load()
      const self = rt.selfOf(exec.agent?.id)
      if (self === undefined) return 'Only Bots on the team can revise proposals.'
      if (!rt.isMain(self) || self !== anbotId()) return ANBOT_ONLY
      const problem = ownChatProblem(exec.agent.id)
      if (problem !== undefined) return problem
      const id = String(args.id ?? '').trim()
      if (id === '') return 'Not revised: id is empty'
      try {
        const record = await reviseProposal(id, args, { self })
        const what = record.changes.length === 0 ? 'Nothing changed' : record.changes.map(change => `${change.field}: ${change.from} → ${change.to}`).join('; ')
        return `Revised proposal ${id}. ${what}${record.changes.length === 0 ? '.' : ' The card shows it.'}`
      } catch (error) {
        return `Not revised: ${error.message}`
      }
    },
  }))

  Object.assign(rt, { proposeBot, reviseProposal, agreeProposal, dropProposal, proposalsView, isNewBot: isNewBotNow })
}
