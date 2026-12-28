import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register, SessionMessage, ToolSpec } from 'claude-code'

import type { PendingTurn, StepCost, SummaryItem } from '../types'
import { MAX_ANSWERS, READ_SCHEMA, RECORD, SCHEMA, SYSTEM, askedEntries, clipAsk, foundFrom, isOpenNeed, merge, parseFound, planFrom, promptFor, replyEntry, splitQuotes, turnText } from './summary'
import { NO_WORK, addTurn, costsOf, spentLine, stepNumbers } from './work'
import type { Step } from './work'

const PANE = 'decisions'
const TITLE = 'Decisions'
const MAIN_TURN_ROWS = 40
const MODEL = 'haiku'
const PANE_DECISIONS = 100
const DEVELOPER_ORIGINS: readonly string[] = ['composer', 'bridge', 'sdk', 'slack-ping']

const items = atom({ plugin: 'decisions', key: 'items' } as const, [] as SummaryItem[], { shape: 'items-1' })
const ask = atom({ plugin: 'decisions', key: 'ask' } as const, '')
const plan = atom({ plugin: 'decisions', key: 'plan' } as const, '')
const answers = atom({ plugin: 'decisions', key: 'answers' } as const, [] as string[])
const model = atom({ plugin: 'decisions', key: 'model' } as const, '')
const pending = atom({ plugin: 'decisions', key: 'pending' } as const, [] as PendingTurn[], { shape: 'pending-1' })
const work = atom({ plugin: 'decisions', key: 'work' } as const, NO_WORK, { shape: 'work-1' })

const KIND: Record<SummaryItem['kind'], { icon: string; label: string }> = {
  need: { icon: '🙋', label: 'needs you' },
  plan: { icon: '⛔', label: 'off plan' },
  review: { icon: '🔍', label: 'review' },
  choice: { icon: '🔀', label: 'choice' },
}

const FILTERS = ['all', 'plan', 'choice', 'review'] as const

const ICON_WIDTH = 3
const LABEL_WIDTH = Math.max(...Object.values(KIND).map(kind => kind.label.length)) + 3

const SUBAGENT = 'subagent'

async function appendQuote($: EngineInterface, item: SummaryItem, after = '') {
  const { text } = await $.prompt.read()
  const lead = text === '' || text.endsWith('\n') ? '' : '\n'
  const source = item.who === '' ? '' : item.who === SUBAGENT ? 'Subagent: ' : `Subagent "${item.who}": `
  await $.prompt.fill({ text: `${lead}> ${source}${item.text}\n${after}`, mode: 'append' })
}

const RECORD_TOOL: ToolSpec = { name: 'record', title: 'Record decisions', description: RECORD, inputSchema: SCHEMA, isDeferred: false }

const agents = new Map<string, string>()

async function whoOf($: EngineInterface, agentId: string | undefined) {
  if (agentId === undefined) return ''
  const agent = agents.get(agentId) ?? (await $.agent.list()).find(one => one.id === agentId)?.description

  return agent || SUBAGENT
}

async function rowsOf($: EngineInterface, query: { agentId?: string; last?: number; after?: string }) {
  const rows: unknown = await $.session.messages(query)

  return Array.isArray(rows) ? (rows as SessionMessage[]) : []
}

async function remember($: EngineInterface, entries: string[]) {
  if (entries.length === 0) return
  await update($, answers, now => [...now, ...entries].slice(-MAX_ANSWERS), { lasts: 'transcript' })
}

async function classify($: EngineInterface, turn: string, who: string, replies: readonly string[], costs: readonly StepCost[]) {
  const [list, first, approved] = await Promise.all([read($, items), read($, ask), read($, plan)])
  const answer = await $.model.complete({
    model: MODEL,
    system: SYSTEM,
    prompt: promptFor(turn, who, list, first, approved, replies),
    schema: READ_SCHEMA,
    maxTokens: 8000,
    timeoutMs: 90_000,
  })
  if (!answer.isAnswered) {
    $.ui.log(`decisions: could not summarize a turn (${answer.reason})`)
    return
  }
  const used = answer.model ?? MODEL
  await update($, model, () => used, { lasts: 'transcript' })
  const found = parseFound(answer.text)
  if (found === null) {
    $.ui.log('decisions: the summary came back in an unreadable shape')
    return
  }
  const isOffPlan = [...list, ...found.decisions].some(one => one.kind === 'plan')
  if (costs.length > 0) await update($, work, now => addTurn(now, costs, isOffPlan ? found.extra : []), { lasts: 'transcript' })
  if (found.decisions.length + found.needs.length + found.resolved.length === 0) return
  await update($, items, now => merge(now, found, who), { lasts: 'transcript' })
}

async function readPending($: EngineInterface) {
  for (let first = (await read($, pending))[0]; first !== undefined; first = (await read($, pending))[0]) {
    const done = first.id
    await classify($, first.turn, first.who, first.answers ?? [], first.costs ?? [])
    await update($, pending, now => now.filter(one => one.id !== done))
  }
}

async function dropRecordTool($: EngineInterface) {
  if (!(await $.tool.list()).some(tool => tool.name === 'mcp__decisions__record')) return
  const { dispose } = await $.tool.register(RECORD_TOOL)
  await dispose()
}

type Installed = { id: string; scope?: string; enabled?: boolean }

const isNewer = (version: string, than: string) => {
  const [mine, theirs] = [version, than].map(one => one.split('.').map(Number)) as [number[], number[]]
  const at = mine.findIndex((part, i) => part !== (theirs[i] ?? 0))

  return at >= 0 && (mine[at] ?? 0) > (theirs[at] ?? 0)
}

async function publishedVersion($: EngineInterface, repository: unknown) {
  if (typeof repository !== 'string' || !repository.startsWith('https://github.com/')) return ''
  const url = `${repository.replace('https://github.com/', 'https://raw.githubusercontent.com/').replace(/\.git$/, '')}/HEAD/.claude-plugin/plugin.json`
  const answer = await $.http.fetch(url, { timeoutMs: 10_000 })

  return answer.ok ? String(JSON.parse(answer.text).version ?? '') : undefined
}

function checkPublished($: EngineInterface, repository: unknown, found: (version: string) => void) {
  $.clock.after(0, async () => {
    const version = await publishedVersion($, repository).catch(() => undefined)
    if (version === undefined) return
    found(version)
    $.ui.invalidate('ui.render')
  })
}

async function openPane($: EngineInterface, repository: unknown, found: (version: string) => void) {
  checkPublished($, repository, found)
  await $.ui.open({ id: PANE, title: TITLE })
}

async function claude($: EngineInterface, ...args: string[]) {
  const ran = await $.process.run(['claude', 'plugin', ...args], { timeoutMs: 180_000 })
  if (ran.exitCode !== 0) throw new Error((ran.stderr || ran.stdout).trim())

  return ran
}

async function updateMod($: EngineInterface, running: string) {
  $.ui.toast('decisions: looking for a new version…')
  const loaded = (await $.state.get({ plugin: 'engine', key: 'plugins' })).value ?? []
  const scope = loaded.find(one => one.name === $.plugin.name)?.scope
  const listed = scope === undefined || scope === 'session' ? [] : (JSON.parse((await claude($, 'list', '--json')).stdout) as Installed[])
  const candidates = listed.filter(one => one.id.startsWith(`${$.plugin.name}@`) && one.scope === scope && one.enabled !== false)
  const mine = candidates[0]
  if (mine === undefined) {
    $.ui.toast('decisions: this copy was not installed from a marketplace, so there is nothing to update')
    return
  }
  if (candidates.length > 1) {
    $.ui.toast(`decisions: installed from several marketplaces (${candidates.map(one => one.id).join(', ')}); update the right one with claude plugin update`)
    return
  }
  await claude($, 'marketplace', 'update', mine.id.slice($.plugin.name.length + 1))
  const updated = await claude($, 'update', mine.id, '--json')
  const answer = JSON.parse(updated.stdout.trim().split('\n').at(-1) ?? '') as { outcome?: string; message?: string; oldVersion?: string; newVersion?: string }
  if (answer.outcome !== 'ok') throw new Error(answer.message)
  if (answer.newVersion === running) {
    $.ui.toast(`decisions: ${answer.message}`)
    return
  }
  $.ui.toast(`decisions: version ${answer.newVersion} is installed, reloading`)
  await $.command.run({ command: 'reload-plugins' })
}

let queue = Promise.resolve()

function readLater($: EngineInterface) {
  const done = new Promise<void>(resolve => {
    $.clock.after(0, () => {
      queue = queue.then(() => readPending($)).catch(err => $.ui.log(`decisions: could not read a turn (${err})`))
      void queue.finally(resolve)
    })
  })
  $.session.waitUntil(done, { label: 'decisions summary' })
}

export const register: Register = (on, options) => {
  const isHaiku = options.haikuReader === true
  const turns = new Map<string, { uuid?: string; prompt: string; steps: Step[] }>()
  let version = ''
  let shown: (typeof FILTERS)[number] = 'all'
  let published = ''
  let repository: unknown
  const keep = (found: string) => {
    published = found
  }

  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: 'decisions',
      description: 'Show what Claude decided on its own and what it needs from you',
    })
    const manifest = JSON.parse(await $.fs.read(`${$.plugin.root}/.claude-plugin/plugin.json`))
    version = String(manifest.version ?? '')
    repository = manifest.repository
    checkPublished($, repository, keep)
    if (isHaiku) {
      readLater($)
      await dropRecordTool($)
    } else {
      await $.tool.register(RECORD_TOOL)
    }

    return next(e)
  })

  on('command.run', { command: 'decisions' }, async $ => {
    await openPane($, repository, keep)

    return { text: 'Decisions pane opened.' }
  })

  on('agent.spawn', async ($, e, next) => {
    const spawned = await next(e)
    if (spawned.agentId !== undefined) agents.set(spawned.agentId, e.description || e.subagentType)

    return spawned
  })

  if (!isHaiku) {
    on('tool.call', { tool: 'mcp__decisions__record' }, async ($, e) => {
      const who = await whoOf($, e.agentId)
      const list = await update($, items, now => merge(now, foundFrom(e), who), { lasts: 'transcript' })
      const open = list.filter(isOpenNeed)
      const result = open.length === 0 ? 'Recorded. No open needs.' : `Recorded. Open needs (id: text):\n${open.map(item => `${item.id}: ${item.text}`).join('\n')}`

      return { result }
    })
  }

  if (isHaiku) on('tool.call', { tool: 'AskUserQuestion' }, async ($, e, next) => {
    const answered = await next(e)
    if (answered.deny === undefined && !answered.isError) await remember($, askedEntries(answered.result))

    return answered
  })

  if (isHaiku) on('prompt.submit', async ($, e, next) => {
    const reply = e.text.trim()
    if (!DEVELOPER_ORIGINS.includes(e.origin.kind) || e.isMeta || reply === '' || e.command?.args.trim() === '') return next(e)
    // Read before next(e): afterwards the transcript may already hold what answers this reply.
    const said = (await rowsOf($, { last: 5 })).findLast(row => row.role === 'assistant' && row.text.trim() !== '')
    const entered = await next(e)
    const { quoted, own } = splitQuotes(entered.drop === undefined ? entered.text : '')
    if (own !== '') await remember($, [replyEntry(quoted || (said?.text ?? ''), own)])

    return entered
  })

  if (isHaiku) on('turn.start', async ($, e, next) => {
    const isMain = e.agentId === undefined
    const last = isMain ? await rowsOf($, { last: 1 }) : []
    turns.set(e.turnId, { uuid: last.at(-1)?.uuid, prompt: e.text, steps: [] })
    if (isMain && e.text.trim() !== '') await update($, ask, now => (now === '' ? clipAsk(e.text) : now), { lasts: 'transcript' })

    return next(e)
  })

  if (isHaiku) on('turn.step', async function* ($, e, next) {
    const at = await $.clock.now()
    const done = yield* next(e)
    const onlyAgents = done.toolUses.length > 0 && done.toolUses.every(use => use.name === 'Agent')
    const until = onlyAgents ? await $.clock.now() : undefined
    turns.get(e.turnId)?.steps.push({ answer: done.answer, uses: done.toolUses.length, tokens: done.usage?.output_tokens ?? 0, at, until })

    return done
  })

  if (isHaiku) on('turn.complete', async ($, e, next) => {
    const end = await $.clock.now()
    // Taken now: a queued turn must not be judged by what the developer says after it finished.
    const replies = await read($, answers)
    const answered = await next(e)
    const started = turns.get(e.turnId)
    turns.delete(e.turnId)

    let rows: SessionMessage[]
    let who = ''
    if (e.agentId !== undefined) {
      rows = await rowsOf($, { agentId: e.agentId })
      who = await whoOf($, e.agentId)
    } else {
      rows = await rowsOf($, started?.uuid === undefined ? { last: MAIN_TURN_ROWS } : { after: started.uuid })
      const approved = planFrom(rows)
      if (approved !== '') await update($, plan, () => approved, { lasts: 'transcript' })
    }

    const prompt = started?.prompt ?? ''
    const asker = e.agentId === undefined ? 'DEVELOPER' : 'TASK FROM THE AGENT'
    const steps = started?.steps ?? []
    const costs = costsOf(steps, end)
    const textOf = (all: SessionMessage[]) => turnText(all, prompt, asker, stepNumbers(all, steps))
    let turn = textOf(rows)
    if (turn === '' && e.agentId !== undefined) turn = textOf([...rows, { role: 'assistant', text: e.answer, toolUses: [] }])
    if (turn !== '') {
      await update($, pending, now => [...now, { id: (now.at(-1)?.id ?? 0) + 1, turn, who, answers: replies, costs }])
      readLater($)
    } else if (costs.length > 0) {
      await update($, work, now => addTurn(now, costs, []), { lasts: 'transcript' })
    }

    return answered
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    const [list, used] = await Promise.all([read($, items), read($, model)])
    const open = list.filter(isOpenNeed)
    const decided = list.filter(item => item.kind !== 'need').length
    if (e.props.hasSurvey || (open.length === 0 && decided === 0)) return next(e)

    const { Box, Button, Text } = $.ui.resolve(e)
    const latest = open.at(-1)

    return (
      <Box>
        <Text color={open.length > 0 ? 'warning' : 'subtle'}>{`🙋 Needs you: ${open.length}`}</Text>
        <Text dimColor>{` · Decided: ${decided}${isHaiku ? ` · by ${used || MODEL}` : ''} `}</Text>
        <Button key="show" label="Show" onPress={() => openPane($, repository, keep)} />
        {latest !== undefined && (
          <Box flexShrink={1}>
            <Text wrap="truncate-end">{` ${latest.text}`}</Text>
          </Box>
        )}
      </Box>
    )
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Button, Text } = $.ui.resolve(e)
    const [list, used, spent] = await Promise.all([read($, items), read($, model), read($, work)])
    const open = list.filter(isOpenNeed).reverse()
    const decided = list.filter(item => item.kind !== 'need').reverse()
    const visible = shown === 'all' ? decided : decided.filter(item => item.kind === shown)
    const settled = list.filter(item => item.kind === 'need' && item.isResolved).reverse().slice(0, 10)
    const row = (item: SummaryItem, isSettled = false) => (
      <Box>
        <Box width={ICON_WIDTH} flexShrink={0}>
          <Text dimColor={isSettled}>{isSettled ? '✅' : KIND[item.kind].icon}</Text>
        </Box>
        <Box width={LABEL_WIDTH} flexShrink={0}>
          <Text dimColor>{`[${KIND[item.kind].label}]`}</Text>
        </Box>
        <Box flexGrow={1} flexShrink={1} flexDirection="column">
          <Text dimColor={isSettled || item.isIgnored}>{`${item.text}${item.who === '' ? '' : ` — ${item.who}`}`}</Text>
          {isOpenNeed(item) && (
            <Box columnGap={1}>
              <Button key={`answer-${item.id}`} label="Answer" onPress={() => appendQuote($, item)} />
              <Button key={`explain-${item.id}`} label="Explain" onPress={() => appendQuote($, item, 'Explain what you mean.')} />
              <Button
                key={`dismiss-${item.id}`}
                label="Dismiss"
                onPress={() => update($, items, now => now.map(one => (one.id === item.id ? { ...one, isResolved: true } : one)), { lasts: 'transcript' })}
              />
            </Box>
          )}
          {item.kind !== 'need' && !item.isIgnored && (
            <Box columnGap={1}>
              <Button key={`ask-${item.id}`} label="Ask" onPress={() => appendQuote($, item)} />
              <Button
                key={`ignore-${item.id}`}
                label="Ignore"
                onPress={() => update($, items, now => now.map(one => (one.id === item.id ? { ...one, isIgnored: true } : one)), { lasts: 'transcript' })}
              />
            </Box>
          )}
        </Box>
      </Box>
    )
    const section = (rows: ReturnType<typeof row>[]) => (
      <Box flexDirection="column" rowGap={1}>
        {rows}
      </Box>
    )

    return (
      <Box flexDirection="column" overflowY="scroll">
        <Box columnGap={1}>
          <Text bold>{version === '' ? $.plugin.name : `${$.plugin.name} v${version}`}</Text>
          {isNewer(published, version) && (
            <Button key="update" label={`Update to ${published}`} onPress={() => updateMod($, version).catch(() => $.ui.toast('decisions: the update failed'))} />
          )}
        </Box>
        <Box columnGap={1}>
          <Text dimColor>{isHaiku ? `Turns are read by ${used || MODEL}` : 'Recorded by the agent itself · Haiku reading is off'}</Text>
          <Button
            key="haiku"
            label={isHaiku ? 'Turn Haiku off' : 'Turn Haiku on'}
            onPress={() => $.config.set({ key: 'decisions.haikuReader', value: !isHaiku })}
          />
        </Box>
        <Text> </Text>
        <Text bold color={open.length > 0 ? 'warning' : undefined}>{`Needs you (${open.length})`}</Text>
        {open.length === 0 ? <Text dimColor>Nothing right now.</Text> : section(open.map(item => row(item)))}
        <Text> </Text>
        <Text bold>{`Decided by Agent (${decided.length})`}</Text>
        {isHaiku && spent.tokens > 0 && <Text dimColor>{spentLine(spent)}</Text>}
        {decided.length > 0 && (
          <Box columnGap={1} marginY={1}>
            {FILTERS.map(kind => (
              <Button
                key={`filter-${kind}`}
                variant={shown === kind ? 'primary' : 'secondary'}
                label={kind === 'all' ? 'All' : `${KIND[kind].icon} ${KIND[kind].label}`}
                onPress={() => {
                  shown = kind
                  $.ui.invalidate('ui.render')
                }}
              />
            ))}
          </Box>
        )}
        {visible.length === 0 ? (
          <Text dimColor>{decided.length === 0 ? 'Nothing yet.' : 'None of this kind.'}</Text>
        ) : (
          section(visible.slice(0, PANE_DECISIONS).map(item => row(item)))
        )}
        {visible.length > PANE_DECISIONS && <Text dimColor>{`Older ${visible.length - PANE_DECISIONS} not shown.`}</Text>}
        {settled.length > 0 && <Text> </Text>}
        {settled.length > 0 && <Text bold dimColor>{`Settled (last ${settled.length})`}</Text>}
        {settled.length > 0 && section(settled.map(item => row(item, true)))}
      </Box>
    )
  })
}
