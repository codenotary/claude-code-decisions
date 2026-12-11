import type { DecisionKind, SummaryItem } from '../types'

export const MAX_ITEMS = 300
const MAX_TURN_CHARS = 40_000
const MAX_ASK_CHARS = 4_000
const MAX_PLAN_CHARS = 6_000
const MAX_WHO_CHARS = 60
const MAX_TOOL_CHARS = 100
const MAX_TEXT_CHARS = 240
const RECENT_DECISIONS = 20

export const SYSTEM = `You read one turn of a Claude Code session (the main session or one of its subagents) and pick out what the developer should see in a running summary beside the chat. Answer only with JSON of this shape: {"decisions":[{"kind":"plan|review|choice","text":"..."}],"needs":[{"text":"..."}],"resolved":[3]}

decisions: what the agent settled on its own that the developer did not explicitly ask for and would want to know. kind is one of:
- plan: it left the agreed plan or the developer's request: skipped, cut, added or reordered a step, changed the approach, stopped early, or did something the request did not cover.
- review: it accepted, rejected, deferred or partly applied findings of a code review, a test run, a linter or another agent's report. Say which finding and what it did.
- choice: it picked one option among several, assumed something it could not check, chose a default or a value, or settled an open question itself.
Compare what the agent did (its text and the AGENT RAN lines) with the developer's request and the approved plan, when one is given: a step left out or an action the plan does not cover is a plan decision even when the agent does not say so.
Leave out routine steps (reading files, running tests, fixing a mistake it just made), anything the developer explicitly asked for, plain results, and options it only proposes without acting on them.

needs: what the agent says it needs from the developer: a decision, an answer, an approval, a review, or an action only they can take (a login, a key, access). Only when the turn says so or is clearly blocked on it. Not a passing offer such as "want me to also...?" unless the work waits on the answer.

resolved: ids of the open needs listed below that this turn settles: the developer answered or did it, or the agent says it no longer needs it.

Do not repeat an item already listed below. Each text is one short concrete sentence of at most 25 words (name the file, finding, step or option), written in the language the developer writes in. Most turns have nothing: then return empty lists.`

export const RECORD = `Adds to the Decisions pane beside the chat, which shows the developer what you decided on your own and what you need from them. It only records: it asks the developer nothing and waits for nothing. Call it in any turn, yours or a subagent's, where one of these happens, together with your other tool calls when you can.

decisions: what you settled on your own that the developer did not explicitly ask for and would want to know. kind is one of:
- plan: you left the agreed plan or the developer's request: skipped, cut, added or reordered a step, changed the approach, stopped early, or did something the request did not cover.
- review: you accepted, rejected, deferred or partly applied findings of a code review, a test run, a linter or another agent's report. Say which finding and what you did.
- choice: you picked one option among several, assumed something you could not check, chose a default or a value, or settled an open question yourself.
Leave out routine steps (reading files, running tests, fixing your own mistake), anything the developer explicitly asked for, and plain results.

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

export type Found = {
  decisions: { kind: DecisionKind; text: string }[]
  needs: { text: string }[]
  resolved: number[]
}

type ToolUse = { tool: string; input: Record<string, unknown>; result?: unknown }
type Row = { role: 'user' | 'assistant'; text: string; toolUses?: readonly ToolUse[]; toolResults?: readonly unknown[] }

const ARG_KEYS = ['description', 'file_path', 'command', 'pattern', 'url', 'path', 'query']

function toolLine(use: ToolUse): string {
  const arg = ARG_KEYS.map(key => use.input[key]).find(value => typeof value === 'string')

  return clip(typeof arg === 'string' ? `${use.tool}: ${arg}` : use.tool, MAX_TOOL_CHARS)
}

export function planFrom(rows: readonly Row[]): string {
  const plans = rows
    .flatMap(row => row.toolUses ?? [])
    .filter(use => use.tool === 'ExitPlanMode')
    .map(use => (use.result as { plan?: unknown } | undefined)?.plan ?? use.input.plan)
    .filter((plan): plan is string => typeof plan === 'string' && plan.trim() !== '')

  return plans.length === 0 ? '' : clip(plans.at(-1)!, MAX_PLAN_CHARS)
}

const spoken = (text: string) => text.replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, '').trim()

export function turnText(rows: readonly Row[], prompt: string): string {
  const lines = rows
    .filter(row => !(row.role === 'user' && (row.toolResults?.length ?? 0) > 0))
    .flatMap(row => {
      const text = spoken(row.text)
      const said = text === '' ? [] : [`${row.role === 'user' ? 'DEVELOPER' : 'AGENT'}: ${text}`]
      const ran = row.role === 'assistant' && (row.toolUses?.length ?? 0) > 0 ? [`AGENT RAN: ${row.toolUses!.map(toolLine).join('; ')}`] : []
      return [...said, ...ran]
    })
  if (!lines.some(line => line.startsWith('AGENT: '))) return ''
  const opening = spoken(prompt)
  if (opening !== '' && !lines.some(line => line === `DEVELOPER: ${opening}`)) {
    lines.unshift(`DEVELOPER: ${opening}`)
  }
  const all = lines.join('\n\n')

  return all.length > MAX_TURN_CHARS ? all.slice(-MAX_TURN_CHARS) : all
}

export function clip(text: string, max: number): string {
  const flat = text.replace(/\s+/g, ' ').trim()

  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat
}

export function clipAsk(text: string): string {
  return clip(spoken(text), MAX_ASK_CHARS)
}

export function promptFor(turn: string, who: string, items: readonly SummaryItem[], ask: string, plan: string): string {
  const open = items.filter(item => item.kind === 'need' && !item.isResolved)
  const recent = items.filter(item => item.kind !== 'need').slice(-RECENT_DECISIONS)

  return [
    `The developer's first request in this session:\n${ask === '' ? '(not known)' : ask}`,
    `The latest approved plan:\n${plan === '' ? '(none)' : plan}`,
    `This turn is from: ${who === '' ? 'the main session' : `a subagent, "${who}"`}`,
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
