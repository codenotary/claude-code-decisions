import type { DecisionKind, SummaryItem } from '../types'

export const MAX_ITEMS = 300
const MAX_TURN_CHARS = 40_000
const MAX_ASK_CHARS = 4_000
const MAX_PLAN_CHARS = 6_000
const MAX_WHO_CHARS = 60
const MAX_TOOL_CHARS = 100
const MAX_TEXT_CHARS = 240
const RECENT_DECISIONS = 20
const MAX_SIDE_CHARS = 400
const MAX_TURN_ANSWER_CHARS = 4_000
export const MAX_ANSWERS = 20

export const SYSTEM = `You read one turn of a Claude Code session (the main session or one of its subagents) and pick out what the developer should see in a running summary beside the chat. Answer only with JSON of this shape: {"decisions":[{"kind":"plan|review|choice","text":"..."}],"extra":[{"step":4,"percent":30}],"needs":[{"text":"..."}],"resolved":[3]}

decisions: what the agent settled on its own that the developer did not explicitly ask for and would want to know. kind is one of:
- plan: it left the agreed plan or the developer's request: skipped, cut, added or reordered a step, changed the approach, stopped early, or did something the request did not cover.
- review: it accepted, rejected, deferred or partly applied findings of a code review, a test run, a linter or another agent's report. Say which finding and what it did.
- choice: it picked one option among several, assumed something it could not check, chose a default or a value, or settled an open question itself.
Compare what the agent did (its text and the AGENT RAN lines) with the developer's request and the approved plan, when one is given: a step left out or an action the plan does not cover is a plan decision even when the agent does not say so.
Tests are part of the work they test. A test file or a test nobody asked for is never a decision and never extra, even when the agent says it added it. This holds for tests only: a CI workflow, a benchmark, an example, a document or any other file nobody asked for is a plan decision and extra.
Leave out routine steps (reading files, running tests, fixing a mistake it just made), anything the developer explicitly asked for, a problem outside the request that it reported and left alone, plain results, and options it only proposes without acting on them.
A choice or instruction of the developer is never a decision of the agent, not even when a subagent or a later turn carries it out. You find them under "The developer's answers and instructions in this session", in DEVELOPER ANSWERED lines and in the answers an AskUserQuestion RETURNED line quotes.
TASK FROM THE AGENT is the task the agent gave this subagent; it is not the developer's words.
Judge each thing a subagent did separately, by the first case that applies:
- It skipped or changed a step of its task: a plan decision.
- A part of the developer's request or plan is not in its task: not a skipped step, leave it out.
- It did something the developer asked for (first request, approved plan, answers): not a decision.
- Only its task asks for it, not the developer: a plan decision, though the subagent just followed its task.

extra: the steps of this turn that hold the work behind a plan decision, one you give now or one already listed below: writing what the developer did not ask for, fixing it, checking it and reading only it needed, such as a look at a file before adding to it. A decision already listed still needs its steps here: the list holds decisions, extra holds the work done in this turn. Lines of one step carry the same number; WROTE is the text of its tool call. List a step once: its number (S4 is 4) and percent, how much of the step is that work, from 1 to 100. It is 100 only when nothing in the step was asked for. When a step also writes something that was asked for, compare the length of the two texts: 30 when about a third of what the agent wrote there is extra. Never count tests, the work behind a choice, the closing message to the developer, or an Agent call: the subagent's own turn counts that work. In a step that also ran other tools only those can be extra, and percent stays their share of the whole step. Give an empty list when there is no plan decision, when it added no work (something was skipped or cut), or when you are not sure.

needs: what the agent says it needs from the developer: a decision, an answer, an approval, a review, or an action only they can take (a login, a key, access). Only when the turn says so or is clearly blocked on it. Not a passing offer such as "want me to also...?" unless the work waits on the answer.

resolved: ids of the open needs listed below that this turn settles: the developer answered or did it, or the agent says it no longer needs it.

Do not repeat a decision or a need already listed below. Each text is one short concrete sentence of at most 25 words (name the file, finding, step or option), written in the language the developer writes in. Most turns have nothing: then return empty lists.`

export const RECORD = `Adds to the Decisions pane beside the chat, which shows the developer what you decided on your own and what you need from them. It only records: it asks the developer nothing and waits for nothing. Call it in any turn, yours or a subagent's, where one of these happens, together with your other tool calls when you can.

decisions: what you settled on your own that the developer did not explicitly ask for and would want to know. kind is one of:
- plan: you left the agreed plan or the developer's request: skipped, cut, added or reordered a step, changed the approach, stopped early, or did something the request did not cover.
- review: you accepted, rejected, deferred or partly applied findings of a code review, a test run, a linter or another agent's report. Say which finding and what you did.
- choice: you picked one option among several, assumed something you could not check, chose a default or a value, or settled an open question yourself.
Leave out routine steps (reading files, running tests, writing tests for what was asked, fixing your own mistake), anything the developer explicitly asked for, a problem outside the request that you reported and left alone, and plain results.
A choice or instruction the developer gave, as an answer to AskUserQuestion or in the chat, is not your decision, not even when you or a subagent carry it out later.

needs: what you need from the developer before the work can go on: a decision, an answer, an approval, a review, or an action only they can take (a login, a key, access). Record it when you ask for it.

resolved: ids of open needs that are now settled: the developer answered or did it, or you no longer need it. Each call answers with the open needs and their ids.

Each text is one short concrete sentence of at most 25 words (name the file, finding, step or option), in the language the developer writes in. Leave a list empty when it has nothing for it.`

export const SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    decisions: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        properties: {
          kind: { type: 'string', enum: ['plan', 'review', 'choice'] },
          text: { type: 'string' },
        },
        required: ['kind', 'text'],
      },
    },
    needs: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        properties: { text: { type: 'string' } },
        required: ['text'],
      },
    },
    resolved: { type: 'array', items: { type: 'integer' } },
  },
  required: ['decisions', 'needs', 'resolved'],
}

const STEP = {
  type: 'object',
  additionalProperties: false,
  properties: { step: { type: 'integer' }, percent: { type: 'integer' } },
  required: ['step', 'percent'],
}

export const READ_SCHEMA = {
  ...SCHEMA,
  properties: { ...SCHEMA.properties, extra: { type: 'array', items: STEP } },
  required: [...SCHEMA.required, 'extra'],
}

export type Found = {
  decisions: { kind: DecisionKind; text: string }[]
  extra: { step: number; percent: number }[]
  needs: { text: string }[]
  resolved: number[]
}

type ToolUse = { tool: string; input: Record<string, unknown>; result?: unknown; text?: string; isError?: boolean }
export type Row = { role: 'user' | 'assistant'; text: string; toolUses?: readonly ToolUse[]; toolResults?: readonly unknown[] }

const ARG_KEYS = ['description', 'file_path', 'notebook_path', 'command', 'pattern', 'url', 'path', 'query']
const WRITTEN_KEYS = ['new_string', 'content', 'command', 'prompt', 'new_source']

const firstString = (input: Record<string, unknown>, keys: readonly string[]) => keys.map(key => input[key]).find(value => typeof value === 'string')

function toolLine(use: ToolUse): string {
  const arg = firstString(use.input, ARG_KEYS)

  return clip(arg === undefined ? use.tool : `${use.tool}: ${arg}`, MAX_TOOL_CHARS)
}

const WROTE = 'WROTE: '

const writtenIn = (uses: readonly ToolUse[]) => uses.map(use => clip(firstString(use.input, WRITTEN_KEYS) ?? '', MAX_TURN_CHARS)).filter(text => text !== '')

/** The longest text each call may keep so that all of them together fit in `room`. */
function shareOf(room: number, lengths: readonly number[]): number {
  let left = room
  const sorted = [...lengths].sort((a, b) => a - b)
  for (const [i, length] of sorted.entries()) {
    const each = Math.floor(left / (sorted.length - i))
    if (length > each) return each
    left -= length
  }

  return MAX_TURN_CHARS
}

type Asked = { questions?: readonly { question?: unknown }[] }
type Answered = Asked & {
  answers?: Record<string, unknown>
  annotations?: Record<string, { notes?: unknown } | undefined>
  response?: unknown
  afkTimeoutMs?: number
}

// The input of a refused or rejected call is whatever the agent sent, so its shape is not trusted.
const questionsOf = ({ questions }: Asked) =>
  Array.isArray(questions) ? (questions as Asked['questions'] & object).flatMap(one => (typeof one?.question === 'string' ? [one.question] : [])).join(' / ') : ''

/** What the developer replied in an AskUserQuestion result; empty when the dialog timed out or got no answer. */
export function answersOf(result: unknown): { question: string; answer: string }[] {
  const given = (result ?? {}) as Answered
  if (given.afkTimeoutMs !== undefined) return []
  const picked = Object.entries(given.answers ?? {}).flatMap(([question, answer]) => {
    if (typeof answer !== 'string' || answer.trim() === '') return []
    const notes = given.annotations?.[question]?.notes

    return [{ question, answer: typeof notes === 'string' && notes.trim() !== '' ? `${answer} (note: ${notes})` : answer }]
  })
  const { response } = given
  if (typeof response !== 'string' || response.trim() === '') return picked

  return [...picked, { question: questionsOf(given), answer: response }]
}

function askedLines(use: ToolUse): string[] {
  const replies = answersOf(use.result)
  if (replies.length > 0) {
    return replies.flatMap(one => [`AGENT ASKED: ${clip(one.question, MAX_SIDE_CHARS)}`, `DEVELOPER ANSWERED: ${clip(one.answer, MAX_TURN_ANSWER_CHARS)}`])
  }
  // A refusal, or a text without the structured result, may not be an answer, so it is not labelled as one.
  const returned = use.isError || use.result === undefined ? (use.text ?? '').trim() : ''

  return [
    `AGENT ASKED: ${clip(questionsOf(use.input as Asked), MAX_SIDE_CHARS)}`,
    returned === '' ? 'DEVELOPER did not answer' : `AskUserQuestion RETURNED: ${clip(returned, MAX_TURN_ANSWER_CHARS)}`,
  ]
}

export function askedEntries(result: unknown): string[] {
  return answersOf(result).map(one => `Agent asked: "${clip(one.question, MAX_SIDE_CHARS)}" → Developer: "${clip(one.answer, MAX_SIDE_CHARS)}"`)
}

/** A reply's `>` lines, without their markers, apart from the developer's own lines. */
export function splitQuotes(text: string): { quoted: string; own: string } {
  const lines = text.split('\n')
  const isQuote = (line: string) => line.trimStart().startsWith('>')

  return {
    quoted: lines.filter(isQuote).map(line => line.replace(/^[\s>]+/, '')).join('\n').trim(),
    own: lines.filter(line => !isQuote(line)).join('\n').trim(),
  }
}

export function replyEntry(said: string, reply: string): string {
  const flat = said.replace(/\s+/g, ' ').trim()
  const end = flat.length > MAX_SIDE_CHARS ? `…${flat.slice(1 - MAX_SIDE_CHARS)}` : flat
  const developer = `Developer: "${clip(reply, MAX_SIDE_CHARS)}"`

  return end === '' ? developer : `Agent: "${end}" → ${developer}`
}

export function planFrom(rows: readonly Row[]): string {
  const plans = rows
    .flatMap(row => row.toolUses ?? [])
    .filter(use => use.tool === 'ExitPlanMode')
    .map(use => (use.result as { plan?: unknown } | undefined)?.plan ?? use.input.plan)
    .filter((plan): plan is string => typeof plan === 'string' && plan.trim() !== '')

  return plans.length === 0 ? '' : clip(plans.at(-1)!, MAX_PLAN_CHARS)
}

export function turnText(rows: readonly Row[], prompt: string, asker: 'DEVELOPER' | 'TASK FROM THE AGENT', numbers: readonly number[] = []): string {
  if (!rows.some(row => row.role === 'assistant' && row.text.trim() !== '')) return ''
  const opening = prompt.trim()
  const linesWith = (each: number) => {
    const lines = rows.flatMap((row, i) => {
      if (row.role === 'user' && (row.toolResults?.length ?? 0) > 0) return []
      const step = numbers[i] ? `S${numbers[i]} ` : ''
      const uses = row.toolUses ?? []
      const said = row.text.trim() === '' ? [] : [`${row.role === 'user' ? asker : `${step}AGENT`}: ${row.text.trim()}`]
      const ran = uses.length > 0 ? [`${step}AGENT RAN: ${uses.map(toolLine).join('; ')}`] : []
      const wrote = each > 0 ? writtenIn(uses).map(text => WROTE + clip(text, each)) : []
      const asked = uses.filter(use => use.tool === 'AskUserQuestion').flatMap(askedLines)
      return [...said, ...ran, ...wrote, ...asked]
    })
    if (opening !== '' && !lines.includes(`${asker}: ${opening}`)) lines.unshift(`${asker}: ${opening}`)

    return lines.join('\n\n')
  }
  const bare = linesWith(0)
  const written = writtenIn(rows.flatMap(row => row.toolUses ?? []))

  return bare.length > MAX_TURN_CHARS ? bare.slice(-MAX_TURN_CHARS) : linesWith(shareOf(MAX_TURN_CHARS - bare.length - written.length * (WROTE.length + 2), written.map(text => text.length)))
}

export function clip(text: string, max: number): string {
  const flat = text.replace(/\s+/g, ' ').trim()

  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat
}

export function clipAsk(text: string): string {
  return clip(text, MAX_ASK_CHARS)
}

export const isOpenNeed = (item: SummaryItem) => item.kind === 'need' && !item.isResolved

export function promptFor(turn: string, who: string, items: readonly SummaryItem[], ask: string, plan: string, answers: readonly string[]): string {
  const open = items.filter(isOpenNeed)
  const recent = items.filter(item => item.kind !== 'need').slice(-RECENT_DECISIONS)

  return [
    `The developer's first request in this session:\n${ask === '' ? '(not known)' : ask}`,
    `The latest approved plan:\n${plan === '' ? '(none)' : plan}`,
    `The developer's answers and instructions in this session:\n${answers.length === 0 ? '(none)' : answers.join('\n')}`,
    `This turn is from: ${who === '' ? 'the main session' : `a subagent, "${who}". The agent wrote its task: look for things in the task that the developer's request above does not ask for`}`,
    `Open needs (id: text):\n${open.length === 0 ? '(none)' : open.map(item => `${item.id}: ${item.text}`).join('\n')}`,
    `Decisions already listed:\n${recent.length === 0 ? '(none)' : recent.map(item => `- ${item.text}`).join('\n')}`,
    `The turn:\n${turn}`,
  ].join('\n\n')
}

export function parseFound(text: string): Found | null {
  const start = text.indexOf('{')
  const end = text.lastIndexOf('}')
  if (start < 0 || end <= start) return null
  try {
    return foundFrom(JSON.parse(text.slice(start, end + 1)))
  } catch {
    return null
  }
}

export function foundFrom(given: unknown): Found {
  const raw = given as Partial<Found>
  const kinds: readonly string[] = ['plan', 'review', 'choice']

  return {
    decisions: (raw.decisions ?? []).filter(d => kinds.includes(d?.kind) && typeof d.text === 'string' && d.text.trim() !== ''),
    extra: (raw.extra ?? []).filter(one => Number.isInteger(one?.step) && one.percent > 0),
    needs: (raw.needs ?? []).filter(n => typeof n?.text === 'string' && n.text.trim() !== ''),
    resolved: (raw.resolved ?? []).filter(id => Number.isInteger(id)),
  }
}

export function merge(items: readonly SummaryItem[], found: Found, who: string): SummaryItem[] {
  let next = items.reduce((top, item) => Math.max(top, item.id), 0)
  const resolved = new Set(found.resolved)
  const added: SummaryItem[] = [
    ...found.decisions.map(d => ({ kind: d.kind, text: d.text })),
    ...found.needs.map(n => ({ kind: 'need' as const, text: n.text })),
  ].map(item => ({ ...item, id: ++next, text: clip(item.text, MAX_TEXT_CHARS), who: clip(who, MAX_WHO_CHARS), isResolved: false }))
  const kept = items.map(item =>
    item.kind === 'need' && resolved.has(item.id) ? { ...item, isResolved: true } : item,
  )

  return [...kept, ...added].slice(-MAX_ITEMS)
}
