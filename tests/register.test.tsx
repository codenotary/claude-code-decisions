import type { AgentInfo, On, SessionMessage } from 'claude-code'
import { expect, mock, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'

const PANE = {
  plugin: 'decisions',
  component: 'Pane',
  requestId: 'decisions',
  props: {
    title: 'Decisions',
    isFocused: false,
    bodyColumns: 80,
    placement: 'dock',
    scroll: { offset: 0, bodyRows: 30 },
    view: {},
  },
} as const

const BAND = {
  plugin: 'decisions',
  component: 'AbovePrompt',
  requestId: 'decisions',
  props: {
    rows: [],
    hasSurvey: false,
    isCollapsed: false,
    isWorking: false,
    maxRows: 3,
    bodyColumns: 120,
    scroll: { offset: 0, bodyRows: 3 },
    view: {},
  },
} as const

const USAGE = { input_tokens: 1, output_tokens: 1, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 }

type Reply = { decisions: { kind: string; text: string }[]; needs: { text: string }[]; resolved: number[] }

function engine(on: On, replies: Reply[], prompts: string[]) {
  const clock = mock.clock(on)
  on('turn.start', (_, e) => ({ turnId: e.turnId }))
  on('turn.complete', () => ({ text: '' }))
  on('session.messages', (_, e) => ({
    value:
      e.agentId === 'a1'
        ? [{ role: 'assistant', text: 'Two findings were noise, so I skipped them.', toolUses: [] }]
        : [
            { role: 'user', text: 'Fix the cart total', toolUses: [], uuid: 'u1' },
            { role: 'assistant', text: 'I skipped the coupon step and need your Stripe key.', toolUses: [], uuid: 'u2' },
          ],
  }))
  const agent = { id: 'a1', description: 'Review the diff', type: 'reviewer', status: 'completed' } as AgentInfo
  on('agent.list', () => ({ value: [agent] }))
  on('model.complete', (_, e) => {
    prompts.push(String(e.prompt))
    const reply = replies.shift() ?? { decisions: [], needs: [], resolved: [] }
    return { value: { isAnswered: true, text: JSON.stringify(reply), usage: USAGE } }
  })

  return clock
}

async function turn($: Engine, turnId: string, agentId?: string) {
  await $.turn.start({ turnId, text: agentId === undefined ? 'Fix the cart total' : '', agentId })
  await $.turn.complete({ turnId, agentId, answer: '', durationMs: 10, isAborted: false, reason: 'answer' })
}

test('a turn adds its decisions and needs to the pane and the band', async ($, on) => {
  const prompts: string[] = []
  const clock = engine(on, [
    { decisions: [{ kind: 'plan', text: 'Skipped the coupon step' }], needs: [{ text: 'Add the Stripe key to .env' }], resolved: [] },
  ], prompts)

  await turn($, 't1')
  await clock.settle()

  expect(prompts[0]).toContain('I skipped the coupon step')
  expect(prompts[0]).toContain('Fix the cart total')

  for (const surface of ['terminal', 'desktop'] as const) {
    const pane = await $.ui.mount({ ...PANE, surface })
    expect((await pane.find({ type: 'Text', text: /^Decided by Agent/ }))?.text).toBe('Decided by Agent (1)')
    expect((await pane.find({ type: 'Text', text: /Skipped/ }))?.text).toBe('Skipped the coupon step')
    expect((await pane.find({ type: 'Text', text: /^\[off plan\]$/ }))?.props.dimColor).toBe(true)
    const columns = (await pane.findAll({ type: 'Box' })).filter(box => box.props.flexShrink === 0).map(box => box.props.width)
    expect(columns).toEqual([3, 12, 3, 12])
    expect((await pane.findAll({ type: 'Box' })).filter(box => box.props.rowGap === 1)).toHaveLength(2)
    expect((await pane.find({ type: 'Text', text: /^⛔$/ }))?.text).toBe('⛔')
    expect((await pane.find({ type: 'Text', text: /Stripe/ }))?.text).toBe('Add the Stripe key to .env')
    expect((await pane.find({ type: 'Text', text: /^🙋$/ }))?.text).toBe('🙋')
    await pane.unmount()

    const band = await $.ui.mount({ ...BAND, surface })
    expect((await band.find({ type: 'Text', text: /Needs you/ }))?.text).toBe('🙋 Needs you: 1')
    await band.unmount()
  }
})

test('a later turn settles a need', async ($, on) => {
  const prompts: string[] = []
  const clock = engine(on, [
    { decisions: [], needs: [{ text: 'Add the Stripe key to .env' }], resolved: [] },
    { decisions: [], needs: [], resolved: [1] },
  ], prompts)

  await turn($, 't1')
  await clock.settle()
  await turn($, 't2')
  await clock.settle()

  expect(prompts[1]).toContain('1: Add the Stripe key to .env')
  const pane = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect((await pane.find({ type: 'Text', text: /^Needs you/ }))?.text).toBe('Needs you (0)')
  expect((await pane.find({ type: 'Text', text: /Settled/ }))?.text).toBe('Settled (last 1)')
  expect((await pane.find({ type: 'Text', text: /✅/ }))?.text).toBe('✅')
  await pane.unmount()
})

test("a subagent's decision is labelled with its description", async ($, on) => {
  const clock = engine(on, [
    { decisions: [{ kind: 'review', text: 'Rejected two lint findings as noise' }], needs: [], resolved: [] },
  ], [])

  await turn($, 't1', 'a1')
  await clock.settle()

  const pane = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect((await pane.find({ type: 'Text', text: /Rejected/ }))?.text).toBe('Rejected two lint findings as noise — Review the diff')
  expect((await pane.find({ type: 'Text', text: /^\[review\]$/ }))?.props.dimColor).toBe(true)
  expect((await pane.find({ type: 'Text', text: /^🔍$/ }))?.text).toBe('🔍')
  await pane.unmount()
})

test('a turn without agent text calls no model and draws no band', async ($, on) => {
  const prompts: string[] = []
  const clock = mock.clock(on)
  on('turn.start', (_, e) => ({ turnId: e.turnId }))
  on('turn.complete', () => ({ text: '' }))
  on('session.messages', () => ({ value: [{ role: 'user', text: 'hello', toolUses: [] }] }))
  on('model.complete', () => {
    prompts.push('called')
    return { value: { isAnswered: true, text: '{}', usage: USAGE } }
  })

  await turn($, 't1')
  await clock.settle()

  expect(prompts).toEqual([])
  const band = await $.ui.mount({ ...BAND, surface: 'terminal' })
  expect(await band.find({ type: 'Text', text: /Needs you/ })).toBeUndefined()
  await band.unmount()
})

test('the approved plan and the tools the agent ran reach the model', async ($, on) => {
  const prompts: string[] = []
  const clock = mock.clock(on)
  on('turn.start', (_, e) => ({ turnId: e.turnId }))
  on('turn.complete', () => ({ text: '' }))
  on('session.messages', () => ({
    value: [
      { role: 'user', text: 'Fix the cart total', toolUses: [], uuid: 'u1' },
      {
        role: 'assistant',
        text: 'Plan approved, editing now.',
        uuid: 'u2',
        toolUses: [
          { tool_use_id: 't1', tool: 'ExitPlanMode', input: {}, result: { plan: '1. Fix cart\n2. Add coupon test' } },
          { tool_use_id: 't2', tool: 'Edit', input: { file_path: 'src/cart.ts' } },
        ],
      },
    ],
  }))
  on('model.complete', (_, e) => {
    prompts.push(String(e.prompt))
    return { value: { isAnswered: true, text: '{"decisions":[],"needs":[],"resolved":[]}', usage: USAGE } }
  })

  await turn($, 't1')
  await clock.settle()

  expect(prompts[0]).toContain('The latest approved plan:\n1. Fix cart 2. Add coupon test')
  expect(prompts[0]).toContain('AGENT RAN: ExitPlanMode; Edit: src/cart.ts')
})

test('the pane and the band name the model that reads the turns', async ($, on) => {
  const clock = mock.clock(on)
  const sets: unknown[] = []
  on('config.set', (_, e) => {
    sets.push([e.key, e.value])
    return { value: e.value }
  })
  on('turn.start', (_, e) => ({ turnId: e.turnId }))
  on('turn.complete', () => ({ text: '' }))
  on('session.messages', () => ({ value: [{ role: 'assistant', text: 'I picked Friday 13:00 myself.', toolUses: [] }] }))
  on('model.complete', () => ({
    value: {
      isAnswered: true,
      text: '{"decisions":[{"kind":"choice","text":"Picked Friday 13:00"}],"needs":[],"resolved":[]}',
      model: 'claude-haiku-5-5',
      usage: USAGE,
    },
  }))

  await turn($, 't1')
  await clock.settle()

  const pane = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect((await pane.find({ type: 'Text', text: /read by/ }))?.text).toBe('Turns are read by claude-haiku-5-5')
  expect((await pane.find({ key: 'haiku' }))?.props.label).toBe('Turn Haiku off')
  await pane.press({ key: 'haiku' })
  expect(sets).toEqual([['decisions.haikuReader', false]])
  expect((await pane.find({ type: 'Text', text: /^🔀$/ }))?.text).toBe('🔀')
  await pane.unmount()

  const band = await $.ui.mount({ ...BAND, surface: 'terminal' })
  expect((await band.find({ type: 'Text', text: /Decided/ }))?.text).toBe(' · Decided: 1 · by claude-haiku-5-5 ')
  await band.unmount()
})

test('the pane opens with the mod name and version', async ($, on) => {
  on('command.register', () => ({ value: { command: 'decisions' } }))
  on('fs.read', () => ({ value: '{ "name": "decisions", "version": "0.2.0" }' }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))

  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })

  const pane = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect((await pane.find({ type: 'Text', text: /^decisions/ }))?.text).toBe('decisions v0.2.0')
  await pane.unmount()
})

test('a turn left unread by a reload is read when the mod starts again', async ($, on) => {
  const clock = mock.clock(on)
  const stored = new Map<string, unknown>([
    ['pending', { shape: 'pending-1', value: [{ id: 1, turn: 'DEVELOPER: tasks.txt\n\nAGENT: Renamed notes.txt to tasks.txt.', who: '' }] }],
    ['items', { shape: 'items-1', value: [{ id: 1, kind: 'need', text: 'Choose todo.txt or tasks.txt', who: '', isResolved: false }] }],
    ['answers', ['Developer: "sent after that turn"']],
  ])
  let version = 1
  on('state.get', (_, e) => ({ value: { value: stored.get(e.key), version: stored.has(e.key) ? 1 : 0 } }))
  on('state.set', (_, e) => {
    stored.set(e.key, e.value)
    version += 1
    return { value: { isSet: true, version } }
  })
  on('command.register', () => ({ value: { command: 'decisions' } }))
  on('fs.read', () => ({ value: '{ "name": "decisions", "version": "0.5.0" }' }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  const prompts: string[] = []
  on('model.complete', (_, e) => {
    prompts.push(String(e.prompt))
    return { value: { isAnswered: true, text: '{"decisions":[],"needs":[],"resolved":[1]}', usage: USAGE } }
  })

  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await clock.settle()

  expect(prompts).toHaveLength(1)
  expect(prompts[0]).toContain('DEVELOPER: tasks.txt')
  expect(answersBlock(prompts[0]!)).toBe('(none)')
  expect(stored.get('pending')).toEqual({ shape: 'pending-1', value: [] })
  const pane = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect((await pane.find({ type: 'Text', text: /^Needs you/ }))?.text).toBe('Needs you (0)')
  await pane.unmount()
})

function sessionMocks(on: On, tools: { name: string; isDeferred?: unknown }[] = []) {
  on('command.register', () => ({ value: { command: 'decisions' } }))
  on('fs.read', () => ({ value: '{ "name": "decisions", "version": "0.6.0" }' }))
  on('tool.register', (_, e) => {
    tools.push(e)
    return { value: { tool: `mcp__decisions__${e.name}` } }
  })
  on('session.start', (_, e) => ({ cwd: e.cwd }))
}

test('with Haiku reading off the agent records through a tool and no model reads its turns', { options: { haikuReader: false } }, async ($, on) => {
  const prompts: string[] = []
  const clock = engine(on, [{ decisions: [{ kind: 'choice', text: 'Should not appear' }], needs: [], resolved: [] }], prompts)
  const tools: { name: string; isDeferred?: unknown }[] = []
  sessionMocks(on, tools)

  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await turn($, 't1')
  await clock.settle()

  expect(prompts).toEqual([])
  expect(tools.map(tool => [tool.name, tool.isDeferred])).toEqual([['record', false]])
  const pane = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect((await pane.find({ type: 'Text', text: /Haiku/ }))?.text).toBe('Recorded by the agent itself · Haiku reading is off')
  expect((await pane.find({ key: 'haiku' }))?.props.label).toBe('Turn Haiku on')
  expect((await pane.find({ type: 'Text', text: /^Decided by Agent/ }))?.text).toBe('Decided by Agent (0)')
  await pane.unmount()
})

test("a record call adds items, settles a need by id and names the subagent", { options: { haikuReader: false } }, async ($, on) => {
  engine(on, [], [])
  sessionMocks(on)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })

  const first = await $.tool.call({
    tool: 'mcp__decisions__record',
    tool_use_id: 'c1',
    decisions: [{ kind: 'choice', text: 'Stored coupon rates as fractions' }],
    needs: [{ text: 'Decide whether coupons stack' }],
    resolved: [],
  })
  expect(first).toEqual({ result: 'Recorded. Open needs (id: text):\n2: Decide whether coupons stack' })

  await $.tool.call({
    tool: 'mcp__decisions__record',
    tool_use_id: 'c2',
    agentId: 'a1',
    decisions: [{ kind: 'review', text: 'Declined the cent rounding finding' }],
    needs: [],
    resolved: [2],
  })

  const pane = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect((await pane.find({ type: 'Text', text: /^Needs you/ }))?.text).toBe('Needs you (0)')
  expect((await pane.find({ type: 'Text', text: /Settled/ }))?.text).toBe('Settled (last 1)')
  expect((await pane.find({ type: 'Text', text: /Declined/ }))?.text).toBe('Declined the cent rounding finding — Review the diff')
  expect((await pane.find({ type: 'Text', text: /fractions/ }))?.text).toBe('Stored coupon rates as fractions')
  await pane.unmount()

  const band = await $.ui.mount({ ...BAND, surface: 'terminal' })
  expect((await band.find({ type: 'Text', text: /Decided/ }))?.text).toBe(' · Decided: 2 ')
  await band.unmount()
})

test('with Haiku reading on, a record tool left from the other mode is taken off', async ($, on) => {
  const registered: string[] = []
  let listed = ['Read', 'mcp__decisions__record']
  on('command.register', () => ({ value: { command: 'decisions' } }))
  on('fs.read', () => ({ value: '{ "name": "decisions", "version": "0.6.2" }' }))
  on('tool.list', () => ({ value: listed.map(name => ({ name, description: '', mcp: name.startsWith('mcp__') })) }))
  on('tool.register', (_, e) => {
    registered.push(e.name)
    return { value: { tool: `mcp__decisions__${e.name}` } }
  })
  on('session.start', (_, e) => ({ cwd: e.cwd }))

  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  expect(registered).toEqual(['record'])

  listed = ['Read']
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  expect(registered).toEqual(['record'])
})

const REPO = 'https://github.com/codenotary/claude-code-decisions'

function publishedMocks(on: On, github: { published: string | Error }, fetched: string[] = []) {
  const clock = mock.clock(on)
  on('command.register', () => ({ value: { command: 'decisions' } }))
  on('fs.read', () => ({ value: JSON.stringify({ name: 'decisions', version: '1.0.0', repository: REPO }) }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('http.fetch', (_, e) => {
    fetched.push(e.url)
    if (github.published instanceof Error) throw github.published
    return { value: { status: 200, ok: true, headers: {}, text: JSON.stringify({ name: 'decisions', version: github.published }) } }
  })

  return clock
}

function updateMocks(on: On, listed: unknown[], update: string, ran: string[], commands: string[], loaded: { scope: string }, refreshExit = 0, toasts: string[] = []) {
  const clock = publishedMocks(on, { published: '1.1.0' })
  on('state.get', { plugin: 'engine', key: 'plugins' }, () => ({
    value: { value: [{ name: 'decisions', scope: loaded.scope, state: 'enabled' }], version: 1 },
  }))
  on('process.run', (_, e) => {
    ran.push(e.argv.join(' '))
    const stdout = e.argv[2] === 'list' ? JSON.stringify(listed) : e.argv[2] === 'update' ? update : ''
    const exitCode = e.argv[2] === 'marketplace' ? refreshExit : 0
    return { value: { exitCode, stdout, stderr: exitCode === 0 ? '' : 'network down', isStdoutTruncated: false, isStderrTruncated: false } }
  })
  on('command.run', (_, e) => {
    commands.push(e.command)
    return { text: '' }
  })
  on('ui.toast', (_, e) => {
    toasts.push(e.text)
    return { value: undefined }
  })

  return clock
}

test('Update installs a newer version from the marketplace and reloads the mod', async ($, on) => {
  const ran: string[] = []
  const commands: string[] = []
  const clock = updateMocks(on, [{ id: 'other@x', scope: 'user' }, { id: 'decisions@old', scope: 'user', enabled: false }, { id: 'decisions@claude-code-decisions', scope: 'user', enabled: true }],
    '{"outcome":"ok","message":"updated","oldVersion":"1.0.0","newVersion":"1.1.0"}', ran, commands, { scope: 'user' })
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await clock.settle()

  const pane = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await pane.press({ key: 'update' })
  await pane.unmount()

  expect(ran).toEqual([
    'claude plugin list --json',
    'claude plugin marketplace update claude-code-decisions',
    'claude plugin update decisions@claude-code-decisions --json',
  ])
  expect(commands).toEqual(['reload-plugins'])
})

test('Update reloads nothing when the version is already the latest or the copy is loaded with --plugin-dir', async ($, on) => {
  const ran: string[] = []
  const commands: string[] = []
  const loaded = { scope: 'user' }
  const clock = updateMocks(on, [{ id: 'decisions@decisions-local', scope: 'user' }],
    '{"outcome":"ok","message":"decisions is already at the latest version (1.0.0).","oldVersion":"1.0.0","newVersion":"1.0.0"}', ran, commands, loaded)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await clock.settle()

  const pane = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await pane.press({ key: 'update' })
  loaded.scope = 'session'
  await pane.press({ key: 'update' })
  await pane.unmount()

  expect(ran).toEqual([
    'claude plugin list --json',
    'claude plugin marketplace update decisions-local',
    'claude plugin update decisions@decisions-local --json',
  ])
  expect(commands).toEqual([])
})

test('Update reloads a session whose install another session already moved to a newer version', async ($, on) => {
  const ran: string[] = []
  const commands: string[] = []
  const clock = updateMocks(on, [{ id: 'decisions@claude-code-decisions', scope: 'user' }],
    '{"outcome":"ok","message":"decisions is already at the latest version (1.1.0).","oldVersion":"1.1.0","newVersion":"1.1.0"}', ran, commands, { scope: 'user' })
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await clock.settle()

  const pane = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await pane.press({ key: 'update' })
  await pane.unmount()

  expect(ran.at(-1)).toBe('claude plugin update decisions@claude-code-decisions --json')
  expect(commands).toEqual(['reload-plugins'])
})

test('Update stops when the marketplace could not be refreshed and says only that it failed', async ($, on) => {
  const ran: string[] = []
  const commands: string[] = []
  const toasts: string[] = []
  const clock = updateMocks(on, [{ id: 'decisions@claude-code-decisions', scope: 'user' }],
    '{"outcome":"ok","message":"updated","oldVersion":"1.0.0","newVersion":"1.1.0"}', ran, commands, { scope: 'user' }, 1, toasts)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await clock.settle()

  const pane = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await pane.press({ key: 'update' })
  await pane.unmount()

  expect(ran).toEqual(['claude plugin list --json', 'claude plugin marketplace update claude-code-decisions'])
  expect(commands).toEqual([])
  expect(toasts.at(-1)).toBe('decisions: the update failed')
})

test('Update does nothing when several enabled installs could be the running one', async ($, on) => {
  const ran: string[] = []
  const commands: string[] = []
  const clock = updateMocks(on, [
    { id: 'decisions@claude-code-decisions', scope: 'user', enabled: true },
    { id: 'decisions@fork', scope: 'user', enabled: true },
    { id: 'decisions@old', scope: 'user', enabled: false },
  ], '{"outcome":"ok","message":"updated","oldVersion":"1.0.0","newVersion":"1.1.0"}', ran, commands, { scope: 'user' })
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await clock.settle()

  const pane = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await pane.press({ key: 'update' })
  await pane.unmount()

  expect(ran).toEqual(['claude plugin list --json'])
  expect(commands).toEqual([])
})

test('the Update button shows only when the version on GitHub is newer than the running one', async ($, on) => {
  const github: { published: string | Error } = { published: '' }
  const fetched: string[] = []
  const clock = publishedMocks(on, github, fetched)
  const cases: [string | Error, string | undefined][] = [['1.1.0', 'Update to 1.1.0'], ['1.0.0', undefined], ['0.9.9', undefined], ['1.0', undefined], [new Error('offline'), undefined]]
  for (const [published, label] of cases) {
    github.published = published
    await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
    await clock.settle()

    const pane = await $.ui.mount({ ...PANE, surface: 'terminal' })
    expect((await pane.find({ key: 'update' }))?.props.label).toBe(label)
    await pane.unmount()
  }
  expect(new Set(fetched)).toEqual(new Set(['https://raw.githubusercontent.com/codenotary/claude-code-decisions/HEAD/.claude-plugin/plugin.json']))
  expect(fetched).toHaveLength(cases.length)
})

test('an open pane shows the Update button once GitHub answers', async ($, on) => {
  const clock = publishedMocks(on, { published: '1.1.0' })
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })

  const pane = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await pane.find({ key: 'update' })).toBeUndefined()
  await clock.settle()
  expect((await pane.find({ key: 'update' }))?.props.label).toBe('Update to 1.1.0')
  await pane.unmount()
})

test('a need offers Answer and Explain in the prompt box and Dismiss to settle it', async ($, on) => {
  const clock = engine(on, [{ decisions: [], needs: [{ text: 'Add the Stripe key to .env' }], resolved: [] }], [])
  const filled: { text: string; mode?: string }[] = []
  let draft = ''
  on('prompt.read', () => ({ value: { text: draft, cursor: draft.length } }))
  on('prompt.fill', (_, e) => {
    filled.push({ text: e.text, mode: e.mode })
    draft += e.text
    return { isFilled: true }
  })

  await turn($, 't1')
  await clock.settle()

  const pane = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await pane.press({ key: 'answer-1' })
  await pane.press({ key: 'explain-1' })
  await pane.press({ key: 'answer-1' })
  expect(filled).toEqual([
    { text: '> Add the Stripe key to .env\n', mode: 'append' },
    { text: '> Add the Stripe key to .env\nExplain what you mean.', mode: 'append' },
    { text: '\n> Add the Stripe key to .env\n', mode: 'append' },
  ])

  await pane.press({ key: 'dismiss-1' })
  expect((await pane.find({ type: 'Text', text: /^Needs you/ }))?.text).toBe('Needs you (0)')
  expect((await pane.find({ type: 'Text', text: /Settled/ }))?.text).toBe('Settled (last 1)')
  expect(await pane.find({ key: 'answer-1' })).toBeUndefined()
  await pane.unmount()
})

test('every decision offers Ask, which quotes it in the prompt box', async ($, on) => {
  const clock = engine(on, [
    {
      decisions: [
        { kind: 'plan', text: 'Skipped the coupon step' },
        { kind: 'review', text: 'Rejected two lint findings as noise' },
        { kind: 'choice', text: 'Stored coupon rates as fractions' },
      ],
      needs: [{ text: 'Add the Stripe key to .env' }],
      resolved: [],
    },
  ], [])
  const filled: { text: string; mode?: string }[] = []
  let draft = ''
  on('prompt.read', () => ({ value: { text: draft, cursor: draft.length } }))
  on('prompt.fill', (_, e) => {
    filled.push({ text: e.text, mode: e.mode })
    draft += e.text
    return { isFilled: true }
  })

  await turn($, 't1')
  await clock.settle()

  const pane = await $.ui.mount({ ...PANE, surface: 'terminal' })
  for (const id of [1, 2, 3]) {
    expect((await pane.find({ key: `ask-${id}` }))?.props.label).toBe('Ask')
    expect(await pane.find({ key: `answer-${id}` })).toBeUndefined()
    expect(await pane.find({ key: `explain-${id}` })).toBeUndefined()
    expect(await pane.find({ key: `dismiss-${id}` })).toBeUndefined()
  }
  expect(await pane.find({ key: 'ask-4' })).toBeUndefined()
  expect(await pane.find({ key: 'answer-4' })).toBeDefined()

  await pane.press({ key: 'ask-1' })
  await pane.press({ key: 'ask-2' })
  draft = 'Why skip the coupon step?'
  await pane.press({ key: 'ask-3' })
  expect(filled).toEqual([
    { text: '> Skipped the coupon step\n', mode: 'append' },
    { text: '> Rejected two lint findings as noise\n', mode: 'append' },
    { text: '\n> Stored coupon rates as fractions\n', mode: 'append' },
  ])
  await pane.unmount()
})

test('every decision offers Ignore, which hides Ask and Ignore and keeps the entry', async ($, on) => {
  const clock = engine(on, [
    {
      decisions: [
        { kind: 'plan', text: 'Skipped the coupon step' },
        { kind: 'review', text: 'Rejected two lint findings as noise' },
      ],
      needs: [{ text: 'Add the Stripe key to .env' }],
      resolved: [],
    },
  ], [])
  const writes: object[] = []
  on('state.set', { plugin: 'decisions', key: 'items' }, (_, e, next) => {
    writes.push(e)
    return next(e)
  })

  await turn($, 't1')
  await clock.settle()

  const pane = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect((await pane.find({ key: 'ignore-1' }))?.props.label).toBe('Ignore')
  expect(await pane.find({ key: 'ignore-3' })).toBeUndefined()

  expect((await pane.find({ type: 'Text', text: /Skipped the coupon step/ }))?.props.dimColor).toBeFalsy()
  await pane.press({ key: 'ignore-1' })
  expect(writes.at(-1)).toMatchObject({ lasts: 'transcript', value: { value: [{ id: 1, isIgnored: true }, { id: 2 }, { id: 3 }] } })
  expect(await pane.find({ key: 'ask-1' })).toBeUndefined()
  expect(await pane.find({ key: 'ignore-1' })).toBeUndefined()
  expect((await pane.find({ type: 'Text', text: /Skipped the coupon step/ }))?.props.dimColor).toBe(true)
  expect((await pane.find({ type: 'Text', text: /Rejected two lint findings/ }))?.props.dimColor).toBeFalsy()
  expect((await pane.find({ type: 'Text', text: /^Decided by Agent/ }))?.text).toBe('Decided by Agent (2)')
  expect((await pane.find({ key: 'ask-2' }))?.props.label).toBe('Ask')
  expect((await pane.find({ key: 'ignore-2' }))?.props.label).toBe('Ignore')
  await pane.unmount()
})

test("a quote of a subagent's entry names the subagent, or says Subagent without a description", async ($, on) => {
  const clock = engine(on, [
    { decisions: [{ kind: 'review', text: 'Rejected two lint findings as noise' }], needs: [{ text: 'Pick the retry count' }], resolved: [] },
    { decisions: [{ kind: 'choice', text: 'Chose a 3 second timeout' }], needs: [], resolved: [] },
  ], [])
  const filled: { text: string; mode?: string }[] = []
  let draft = ''
  on('prompt.read', () => ({ value: { text: draft, cursor: draft.length } }))
  on('prompt.fill', (_, e) => {
    filled.push({ text: e.text, mode: e.mode })
    draft += e.text
    return { isFilled: true }
  })

  await turn($, 't1', 'a1')
  await turn($, 't2', 'a9')
  await clock.settle()

  const pane = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await pane.press({ key: 'ask-1' })
  await pane.press({ key: 'answer-2' })
  await pane.press({ key: 'ask-3' })
  expect(filled).toEqual([
    { text: '> Subagent "Review the diff": Rejected two lint findings as noise\n', mode: 'append' },
    { text: '> Subagent "Review the diff": Pick the retry count\n', mode: 'append' },
    { text: '> Subagent: Chose a 3 second timeout\n', mode: 'append' },
  ])
  await pane.unmount()
})

test('opening the pane reads the version on GitHub again', async ($, on) => {
  const github: { published: string | Error } = { published: '1.0.0' }
  const fetched: string[] = []
  const clock = publishedMocks(on, github, fetched)
  on('ui.open', () => ({ value: { isPlaced: true } }))
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await clock.settle()

  github.published = '1.1.0'
  await $.command.run({ command: 'decisions', args: '', origin: { kind: 'composer' }, presentation: { isFullscreen: false, columns: 80 } })
  await clock.settle()

  expect(fetched).toHaveLength(2)
  const pane = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect((await pane.find({ key: 'update' }))?.props.label).toBe('Update to 1.1.0')
  await pane.unmount()
})

test('a failed check keeps the Update button an earlier check found', async ($, on) => {
  const github: { published: string | Error } = { published: '1.1.0' }
  const clock = publishedMocks(on, github)
  on('ui.open', () => ({ value: { isPlaced: true } }))
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await clock.settle()

  github.published = new Error('offline')
  await $.command.run({ command: 'decisions', args: '', origin: { kind: 'composer' }, presentation: { isFullscreen: false, columns: 80 } })
  await clock.settle()

  const pane = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect((await pane.find({ key: 'update' }))?.props.label).toBe('Update to 1.1.0')
  await pane.unmount()
})

test('the filter above Decided by Agent shows one kind at a time', async ($, on) => {
  const clock = engine(on, [
    {
      decisions: [
        { kind: 'plan', text: 'Skipped the coupon step' },
        { kind: 'review', text: 'Rejected two lint findings' },
        { kind: 'choice', text: 'Picked Friday 13:00' },
      ],
      needs: [],
      resolved: [],
    },
  ], [])
  await turn($, 't1')
  await clock.settle()

  const pane = await $.ui.mount({ ...PANE, surface: 'terminal' })
  const shownTexts = async () => (await pane.findAll({ type: 'Text' })).map(text => text.text).filter(text => /coupon|lint|Friday/.test(text ?? ''))
  expect(await shownTexts()).toHaveLength(3)
  const filters = (await pane.findAll({ type: 'Button' })).filter(button => String(button.key).startsWith('filter-'))
  expect(filters.map(button => button.props.label)).toEqual(['All', '⛔ off plan', '🔀 choice', '🔍 review'])
  expect((await pane.find({ key: 'filter-all' }))?.props.variant).toBe('primary')
  expect((await pane.findAll({ type: 'Box' })).filter(box => box.props.marginY === 1)).toHaveLength(1)

  await pane.press({ key: 'filter-review' })
  expect(await shownTexts()).toEqual(['Rejected two lint findings'])
  expect((await pane.find({ key: 'filter-review' }))?.props.variant).toBe('primary')
  expect((await pane.find({ key: 'filter-all' }))?.props.variant).toBe('secondary')
  expect((await pane.find({ type: 'Text', text: /^Decided by Agent/ }))?.text).toBe('Decided by Agent (3)')

  await pane.press({ key: 'filter-all' })
  expect(await shownTexts()).toHaveLength(3)
  await pane.unmount()
})

const QUESTION = 'Do coupons stack?'
const ASKED = { questions: [{ question: QUESTION, header: 'Coupons', options: [], multiSelect: false }] }
const ANSWERS_HEAD = "The developer's answers and instructions in this session:\n"

const answered = (more: object = {}) => ({ ...ASKED, answers: { [QUESTION]: 'No, take the largest' }, ...more })

const answersBlock = (prompt: string) => prompt.split(ANSWERS_HEAD)[1]!.split('\n\nThis turn is from:')[0]!

function askingTurn(on: On, uses: { tool_use_id: string; input?: Record<string, unknown>; result?: unknown; text?: string; isError?: true }[], prompts: string[], systems: string[] = []) {
  const clock = mock.clock(on)
  on('turn.start', (_, e) => ({ turnId: e.turnId }))
  on('turn.complete', () => ({ text: '' }))
  on('session.messages', () => ({
    value: [
      { role: 'assistant', text: 'One thing to settle.', toolUses: uses.map(use => ({ tool: 'AskUserQuestion', input: ASKED, ...use })) },
    ],
  }))
  on('model.complete', (_, e) => {
    prompts.push(String(e.prompt))
    systems.push(String(e.system))
    return { value: { isAnswered: true, text: '{"decisions":[],"needs":[],"resolved":[]}', usage: USAGE } }
  })

  return clock
}

test('the question the agent asked and the answer of the developer reach the model', async ($, on) => {
  const prompts: string[] = []
  const systems: string[] = []
  const clock = askingTurn(on, [
    { tool_use_id: 'q1', result: answered({ annotations: { [QUESTION]: { notes: 'until March' } } }) },
    { tool_use_id: 'q2', result: { ...ASKED, answers: {}, response: 'Ask me after the release' } },
  ], prompts, systems)

  await turn($, 't1')
  await clock.settle()

  expect(prompts[0]).toContain(`AGENT ASKED: ${QUESTION}\n\nDEVELOPER ANSWERED: No, take the largest (note: until March)`)
  expect(prompts[0]).toContain('DEVELOPER ANSWERED: Ask me after the release')
  expect(systems[0]).toContain('DEVELOPER ANSWERED')
  expect(systems[0]).toContain('not even when a subagent or a later turn carries it out')
})

test('a question that timed out or was refused is not an answer of the developer', async ($, on) => {
  const prompts: string[] = []
  const clock = askingTurn(on, [
    { tool_use_id: 'q1', result: answered({ afkTimeoutMs: 60_000 }) },
    { tool_use_id: 'q2', isError: true, text: '  ' },
    { tool_use_id: 'q3', result: { ...ASKED, answers: {} } },
  ], prompts)

  await turn($, 't1')
  await clock.settle()

  expect(prompts[0]!.match(/DEVELOPER did not answer/g)).toHaveLength(3)
  expect(prompts[0]).not.toContain('DEVELOPER ANSWERED:')
  expect(prompts[0]).not.toContain('take the largest')
})

test('without a structured result the model reads what the tool returned, not as an answer of the developer', async ($, on) => {
  const prompts: string[] = []
  const clock = askingTurn(on, [{ tool_use_id: 'q1', text: 'No response after 60s.' }], prompts)

  await turn($, 't1')
  await clock.settle()

  expect(prompts[0]).toContain(`AGENT ASKED: ${QUESTION}\n\nAskUserQuestion RETURNED: No response after 60s.`)
  expect(prompts[0]).not.toContain('DEVELOPER ANSWERED:')
})

test('the text of a refused question reaches the model, not as an answer of the developer', async ($, on) => {
  const prompts: string[] = []
  const clock = askingTurn(on, [{ tool_use_id: 'q1', isError: true, result: 'Refused: ask after the release', text: 'Refused: ask after the release' }], prompts)

  await turn($, 't1')
  await clock.settle()

  expect(prompts[0]).toContain(`AGENT ASKED: ${QUESTION}\n\nAskUserQuestion RETURNED: Refused: ask after the release`)
  expect(prompts[0]).not.toContain('DEVELOPER did not answer')
  expect(prompts[0]).not.toContain('DEVELOPER ANSWERED:')
})

test('malformed questions do not stop the turn from being read', async ($, on) => {
  const prompts: string[] = []
  const clock = askingTurn(on, [
    { tool_use_id: 'q1', isError: true, input: { questions: '[{"question":"Do coupons stack?"}]' } },
    { tool_use_id: 'q2', input: { questions: [null] } },
    { tool_use_id: 'q3', result: { questions: 'x', response: 'Later' } },
  ], prompts)

  await turn($, 't1')
  await clock.settle()

  expect(prompts[0]).toContain('AGENT: One thing to settle.')
  expect(prompts[0]).toContain('DEVELOPER ANSWERED: Later')
})

test('the answer of the developer is cut only past 4000 characters in the text of the turn it was given in', async ($, on) => {
  const prompts: string[] = []
  const whole = `${'a'.repeat(600)} end`
  const huge = 'b'.repeat(50_000)
  const clock = askingTurn(on, [
    { tool_use_id: 'q1', result: answered({ answers: { [QUESTION]: whole } }) },
    { tool_use_id: 'q2', result: answered({ answers: { [QUESTION]: huge } }) },
    { tool_use_id: 'q3', text: huge },
  ], prompts)

  await turn($, 't1')
  await clock.settle()

  const cut = `${'b'.repeat(3999)}…`
  expect(prompts[0]).toContain('AGENT: One thing to settle.\n\nAGENT RAN: AskUserQuestion')
  expect(prompts[0]).toContain(`AGENT ASKED: ${QUESTION}\n\nDEVELOPER ANSWERED: ${whole}\n\n`)
  expect(prompts[0]).toContain(`AGENT ASKED: ${QUESTION}\n\nDEVELOPER ANSWERED: ${cut}\n\n`)
  expect(prompts[0]!.endsWith(`AskUserQuestion RETURNED: ${cut}`)).toBe(true)
})

test('an answer to AskUserQuestion is still known when a subagent reports', async ($, on) => {
  const prompts: string[] = []
  const clock = engine(on, [], prompts)
  on('tool.call', () => ({ result: answered() }))

  await $.tool.call({ tool: 'AskUserQuestion', tool_use_id: 'q1', ...ASKED })
  await turn($, 't1', 'a1')
  await clock.settle()

  expect(answersBlock(prompts[0]!)).toBe(`Agent asked: "${QUESTION}" → Developer: "No, take the largest"`)
})

test('a timed out or refused question is not remembered', async ($, on) => {
  const prompts: string[] = []
  const clock = engine(on, [], prompts)
  const outcomes = [{ result: answered({ afkTimeoutMs: 60_000 }) }, { deny: 'no' }, { isError: true as const, result: 'rejected', text: 'rejected' }]
  on('tool.call', () => outcomes.shift()!)

  for (const id of ['q1', 'q2', 'q3']) await $.tool.call({ tool: 'AskUserQuestion', tool_use_id: id, ...ASKED })
  await turn($, 't1', 'a1')
  await clock.settle()

  expect(answersBlock(prompts[0]!)).toBe('(none)')
})

test("a reply in the chat is remembered with the end of the agent's message before it", async ($, on) => {
  const prompts: string[] = []
  const clock = engine(on, [], prompts)
  on('prompt.submit', (_, e) => ({ text: e.text }))

  await $.prompt.submit({ text: 'Keep the old one', origin: { kind: 'composer' }, wait: false })
  await $.prompt.submit({ text: 'A task finished', origin: { kind: 'task-notification' }, wait: false })
  await $.prompt.submit({ text: '  ', origin: { kind: 'composer' }, wait: false })
  await $.prompt.submit({ text: '/tmp is full, write to /var instead', origin: { kind: 'bridge' }, wait: false })
  await turn($, 't1', 'a1')
  await clock.settle()

  const agent = 'Agent: "I skipped the coupon step and need your Stripe key."'
  expect(answersBlock(prompts[0]!)).toBe(`${agent} → Developer: "Keep the old one"\n${agent} → Developer: "/tmp is full, write to /var instead"`)
})

test('a slash command is remembered only when it carries arguments', async ($, on) => {
  const prompts: string[] = []
  const clock = engine(on, [], prompts)
  on('prompt.submit', (_, e) => ({ text: e.text }))
  const submit = (name: string, args: string) =>
    $.prompt.submit({ text: `/${name} ${args}`, command: { name, args }, origin: { kind: 'composer' }, wait: false })

  await submit('decisions', '')
  await submit('compact', '  ')
  await submit('implement', 'add a new callback directly')
  await turn($, 't1', 'a1')
  await clock.settle()

  expect(answersBlock(prompts[0]!)).toBe('Agent: "I skipped the coupon step and need your Stripe key." → Developer: "/implement add a new callback directly"')
})

test('quoted lines of a reply take the place of the agent message as its question', async ($, on) => {
  const prompts: string[] = []
  const clock = engine(on, [], prompts)
  const entered: string[] = []
  on('prompt.submit', (_, e) => {
    entered.push(e.text)
    return { text: e.text }
  })
  const quoted = '> Add the Stripe key to .env\n  > and the webhook secret\nUse the test key'

  await $.prompt.submit({ text: quoted, origin: { kind: 'composer' }, wait: false })
  await $.prompt.submit({ text: '> Add the Stripe key to .env\n', origin: { kind: 'composer' }, wait: false })
  await turn($, 't1', 'a1')
  await clock.settle()

  expect(entered[0]).toBe(quoted)
  expect(answersBlock(prompts[0]!)).toBe('Agent: "Add the Stripe key to .env and the webhook secret" → Developer: "Use the test key"')
})

test('a reply that quotes two questions is remembered with both and with both answers', async ($, on) => {
  const prompts: string[] = []
  const clock = engine(on, [], prompts)
  on('prompt.submit', (_, e) => ({ text: e.text }))

  await $.prompt.submit({ text: '> Do coupons stack?\nNo\n\n>> Which key?\nThe test one', origin: { kind: 'composer' }, wait: false })
  await turn($, 't1', 'a1')
  await clock.settle()

  expect(answersBlock(prompts[0]!)).toBe('Agent: "Do coupons stack? Which key?" → Developer: "No The test one"')
})

test('each side of a remembered exchange keeps up to 400 characters', async ($, on) => {
  const prompts: string[] = []
  const clock = engine(on, [], prompts)
  const long = 'z'.repeat(400)
  on('tool.call', () => ({ result: { ...ASKED, answers: { [QUESTION]: long } } }))
  on('prompt.submit', (_, e) => ({ text: e.text }))

  await $.tool.call({ tool: 'AskUserQuestion', tool_use_id: 'q1', ...ASKED })
  await $.prompt.submit({ text: long, origin: { kind: 'composer' }, wait: false })
  await turn($, 't1', 'a1')
  await clock.settle()

  const lines = answersBlock(prompts[0]!).split('\n')
  expect(lines).toHaveLength(2)
  for (const line of lines) expect(line).toContain(`Developer: "${long}"`)
})

test('a prompt the developer does not see as typed is not remembered, a ping from Slack is', async ($, on) => {
  const prompts: string[] = []
  const clock = engine(on, [], prompts)
  on('prompt.submit', (_, e) => ({ text: e.text }))

  await $.prompt.submit({ text: 'A reminder to commit', isMeta: true, origin: { kind: 'composer' }, wait: false })
  await $.prompt.submit({ text: 'Ship it on Friday', origin: { kind: 'slack-ping' }, wait: false })
  await turn($, 't1', 'a1')
  await clock.settle()

  expect(answersBlock(prompts[0]!)).toBe('Agent: "I skipped the coupon step and need your Stripe key." → Developer: "Ship it on Friday"')
})

test("a reply is paired with the agent's message from before the reply entered", async ($, on) => {
  const prompts: string[] = []
  const rows: SessionMessage[] = [
    { role: 'assistant', text: 'Do coupons stack?', toolUses: [] },
    { role: 'assistant', text: '', toolUses: [{ tool_use_id: 't1', tool: 'Read', input: {} }] },
  ]
  const clock = mock.clock(on)
  on('turn.start', (_, e) => ({ turnId: e.turnId }))
  on('turn.complete', () => ({ text: '' }))
  on('session.messages', (_, e) => ({ value: e.agentId === 'a1' ? [{ role: 'assistant', text: 'Done.', toolUses: [] }] : [...rows] }))
  on('agent.list', () => ({ value: [] }))
  on('prompt.submit', (_, e) => {
    rows.push({ role: 'assistant', text: 'Noted, they do not stack.', toolUses: [] })
    return { text: e.text }
  })
  on('model.complete', (_, e) => {
    prompts.push(String(e.prompt))
    return { value: { isAnswered: true, text: '{"decisions":[],"needs":[],"resolved":[]}', usage: USAGE } }
  })

  await $.prompt.submit({ text: 'No', origin: { kind: 'composer' }, wait: false })
  await turn($, 't1', 'a1')
  await clock.settle()

  expect(answersBlock(prompts[0]!)).toBe('Agent: "Do coupons stack?" → Developer: "No"')
})

test('each side longer than 400 characters is cut to 400, the agent message from its start', async ($, on) => {
  const prompts: string[] = []
  const clock = mock.clock(on)
  const [question, answer, said, reply] = ['q', 'a', 's', 'r'].map(letter => `${letter.toUpperCase()}${letter.repeat(500)}${letter.toUpperCase()}`) as [string, string, string, string]
  on('turn.start', (_, e) => ({ turnId: e.turnId }))
  on('turn.complete', () => ({ text: '' }))
  on('session.messages', (_, e) => ({ value: [{ role: 'assistant', text: e.agentId === 'a1' ? 'Done.' : said, toolUses: [] }] }))
  on('agent.list', () => ({ value: [] }))
  on('tool.call', () => ({ result: { ...ASKED, answers: { [question]: answer } } }))
  on('prompt.submit', (_, e) => ({ text: e.text }))
  on('model.complete', (_, e) => {
    prompts.push(String(e.prompt))
    return { value: { isAnswered: true, text: '{"decisions":[],"needs":[],"resolved":[]}', usage: USAGE } }
  })

  await $.tool.call({ tool: 'AskUserQuestion', tool_use_id: 'q1', ...ASKED })
  await $.prompt.submit({ text: reply, origin: { kind: 'composer' }, wait: false })
  await turn($, 't1', 'a1')
  await clock.settle()

  const head = (text: string) => `${text.slice(0, 399)}…`
  expect(answersBlock(prompts[0]!)).toBe(
    `Agent asked: "${head(question)}" → Developer: "${head(answer)}"\nAgent: "…${said.slice(-399)}" → Developer: "${head(reply)}"`,
  )
})

test('only the last 20 replies are kept, each side clipped', async ($, on) => {
  const prompts: string[] = []
  const clock = mock.clock(on)
  on('turn.start', (_, e) => ({ turnId: e.turnId }))
  on('turn.complete', () => ({ text: '' }))
  on('session.messages', (_, e) => ({
    value: e.agentId === 'a1' ? [{ role: 'assistant', text: 'Done.', toolUses: [] }] : [{ role: 'assistant', text: `${'x'.repeat(500)} Which one?`, toolUses: [] }],
  }))
  on('agent.list', () => ({ value: [] }))
  on('prompt.submit', (_, e) => ({ text: e.text }))
  on('model.complete', (_, e) => {
    prompts.push(String(e.prompt))
    return { value: { isAnswered: true, text: '{"decisions":[],"needs":[],"resolved":[]}', usage: USAGE } }
  })

  for (let n = 1; n <= 21; n++) await $.prompt.submit({ text: `reply ${n} ${'y'.repeat(500)}`, origin: { kind: 'sdk' }, wait: false })
  await turn($, 't1', 'a1')
  await clock.settle()

  const lines = answersBlock(prompts[0]!).split('\n')
  expect(lines).toHaveLength(20)
  expect(lines[0]).toContain('Developer: "reply 2 ')
  expect(lines[0]).toContain('x Which one?" → Developer')
  expect(lines[0]!.length).toBeLessThan(830)
})

test('the text that entered is remembered, not the text another hook rewrote', async ($, on) => {
  const prompts: string[] = []
  const clock = engine(on, [], prompts)
  on('prompt.submit', (_, e) => (e.text === 'Drop it all' ? { drop: 'blocked' } : { text: 'Keep the new one' }))

  await $.prompt.submit({ text: 'Keep the old one', origin: { kind: 'composer' }, wait: false })
  expect(await $.prompt.submit({ text: 'Drop it all', origin: { kind: 'composer' }, wait: false })).toEqual({ drop: 'blocked' })
  await turn($, 't1', 'a1')
  await clock.settle()

  expect(answersBlock(prompts[0]!)).toBe('Agent: "I skipped the coupon step and need your Stripe key." → Developer: "Keep the new one"')
})

test('a queued turn is read without the replies the developer sent after it finished', async ($, on) => {
  const prompts: string[] = []
  const clock = engine(on, [], prompts)
  on('prompt.submit', (_, e) => ({ text: e.text }))

  await turn($, 't1', 'a1')
  await $.prompt.submit({ text: 'Use the largest coupon', origin: { kind: 'composer' }, wait: false })
  await clock.settle()

  expect(answersBlock(prompts[0]!)).toBe('(none)')
})

test("a subagent's task is labelled as the agent's words, not the developer's", async ($, on) => {
  const task = 'Drop the coupon step and review the diff'
  const prompts: string[] = []
  const systems: string[] = []
  const clock = mock.clock(on)
  on('turn.start', (_, e) => ({ turnId: e.turnId }))
  on('turn.complete', () => ({ text: '' }))
  on('session.messages', (_, e) => ({
    value:
      e.agentId === 'a1'
        ? [{ role: 'user', text: task, toolUses: [] }, { role: 'assistant', text: 'Dropped it.', toolUses: [] }]
        : e.agentId === 'a2'
          ? [{ role: 'user', text: task, toolUses: [] }]
          : e.agentId === 'a3'
            ? [
                { role: 'assistant', text: '', toolUses: [{ tool_use_id: 'f1', tool: 'Agent', input: { description: 'Review the diff' } }] },
                { role: 'user', text: 'You are a forked worker. Execute the directive.', toolUses: [], toolResults: [{ tool_use_id: 'f1', text: 'done', isError: false }] },
                { role: 'assistant', text: 'Dropped it.', toolUses: [] },
              ]
            : [{ role: 'user', text: 'Fix the cart total', toolUses: [], uuid: 'u1' }, { role: 'assistant', text: 'Fixed it.', toolUses: [] }],
  }))
  on('agent.list', () => ({ value: [] }))
  on('model.complete', (_, e) => {
    prompts.push(String(e.prompt))
    systems.push(String(e.system))
    return { value: { isAnswered: true, text: '{"decisions":[],"needs":[],"resolved":[]}', usage: USAGE } }
  })

  for (const [turnId, agentId] of [['t1', 'a1'], ['t2', 'a2'], ['t4', 'a3']] as const) {
    await $.turn.start({ turnId, text: task, agentId })
    await $.turn.complete({ turnId, agentId, answer: 'Dropped it.', durationMs: 10, isAborted: false, reason: 'answer' })
  }
  await turn($, 't3')
  await clock.settle()

  for (const prompt of prompts.slice(0, 2)) {
    expect(prompt).toContain(`The turn:\nTASK FROM THE AGENT: ${task}\n\nAGENT: Dropped it.`)
    expect(prompt).not.toContain('DEVELOPER:')
  }
  expect(prompts[2]).toContain(`The turn:\nTASK FROM THE AGENT: ${task}\n\nAGENT RAN: Agent: Review the diff\n\nAGENT: Dropped it.`)
  expect(prompts[2]!.split(`TASK FROM THE AGENT: ${task}`)).toHaveLength(2)
  expect(prompts[2]).not.toContain('DEVELOPER:')
  expect(prompts[2]).not.toContain('forked worker')
  expect(prompts[3]).toContain('The turn:\nDEVELOPER: Fix the cart total\n\nAGENT: Fixed it.')
  expect(prompts[3]).not.toContain('TASK FROM THE AGENT')
  expect(systems[0]).toContain(
    [
      "TASK FROM THE AGENT is the task the agent gave this subagent; it is not the developer's words.",
      "Judge each thing a subagent did separately, by the first case that applies:",
      "- It skipped or changed a step of its task: a plan decision.",
      "- A part of the developer's request or plan is not in its task: not a skipped step, leave it out.",
      "- It did something the developer asked for (first request, approved plan, answers): not a decision.",
      "- Only its task asks for it, not the developer: a plan decision, though the subagent just followed its task.",
    ].join('\n'),
  )
})

type Step = { answer: string; tools: string[]; tokens: number; ms: number }

function answerSteps(on: On, given: Step[]) {
  on('turn.step', async function* (_, e) {
    const step = given.shift()!

    return { turnId: e.turnId, index: e.index, answer: step.answer, toolUses: step.tools.map(name => ({ name, input: {} })), stopReason: 'tool_use' as const, usage: { ...USAGE, output_tokens: step.tokens, model: 'claude-opus-5-6' } }
  })
}

async function step($: Engine, clock: ReturnType<typeof mock.clock>, of: { turnId: string; index: number; agentId?: string }, ms: number) {
  for await (const _ of $.turn.step({ ...of, model: 'claude-opus-5-6', messageCount: 1 }));
  await clock.advance(ms)
}

async function turnOf($: Engine, clock: ReturnType<typeof mock.clock>, turnId: string, steps: Step[], agentId?: string, answer = '') {
  await $.turn.start({ turnId, text: 'Fix the cart total', agentId })
  for (const [index, { ms }] of steps.entries()) await step($, clock, { turnId, index, agentId }, ms)
  await $.turn.complete({ turnId, agentId, answer, durationMs: 10, isAborted: false, reason: 'answer' })
}

const said = (text: string): SessionMessage => ({ role: 'assistant', text, toolUses: [] })
const ran = (tool: string, description: string): SessionMessage => ({ role: 'assistant', text: '', toolUses: [{ tool_use_id: description, tool, input: { description } }] })
const result: SessionMessage = { role: 'user', text: '', toolUses: [], toolResults: [{ tool_use_id: 't', text: 'ok', isError: false }] }

function readsAs(on: On, rows: SessionMessage[], replies: string[], prompts: string[]) {
  const clock = mock.clock(on)
  on('turn.start', (_, e) => ({ turnId: e.turnId }))
  on('turn.complete', () => ({ text: '' }))
  on('agent.list', () => ({ value: [] }))
  on('session.messages', () => ({ value: rows }))
  on('model.complete', (_, e) => {
    prompts.push(String(e.prompt))

    return { value: { isAnswered: true, text: replies.shift()!, usage: USAGE } }
  })

  return clock
}

async function shareIn($: Engine) {
  const pane = await $.ui.mount({ ...PANE, surface: 'terminal' })
  const line = (await pane.find({ type: 'Text', text: /^off plan:/ }))?.text
  await pane.unmount()

  return line
}

const reply = (decisions: { kind: string; text: string }[], extra: { step: number; percent: number }[] = []) => JSON.stringify({ decisions, extra, needs: [], resolved: [] })

test('the pane shows the tokens and time that went to off plan work, also when its decision is already listed', async ($, on) => {
  const prompts: string[] = []
  const rows = [said('Reading the cart.'), ran('Bash', 'Read cart'), result, ran('Bash', 'Read tax'), result, ran('Bash', 'Add a retry layer'), result, said('Done.')]
  const clock = readsAs(on, rows, [
    reply([{ kind: 'plan', text: 'Added a retry layer' }], [{ step: 2, percent: 100 }, { step: 9, percent: 100 }, { step: 1, percent: -20 }]),
    reply([], [{ step: 1, percent: 30 }, { step: 2, percent: 60 }, { step: 2, percent: 60 }]),
  ], prompts)
  const steps = [
    { answer: 'Reading the cart.', tools: ['Bash', 'Bash'], tokens: 1000, ms: 60_000 },
    { answer: '', tools: ['Bash'], tokens: 2000, ms: 180_000 },
    { answer: 'Done.', tools: [], tokens: 1000, ms: 60_000 },
  ]
  answerSteps(on, [...steps, ...steps])

  await turnOf($, clock, 't1', steps)
  await clock.settle()

  expect(prompts[0]).toContain('S1 AGENT: Reading the cart.\n\nS1 AGENT RAN: Bash: Read cart\n\nS1 AGENT RAN: Bash: Read tax\n\nS2 AGENT RAN: Bash: Add a retry layer\n\nS3 AGENT: Done.')
  expect(await shareIn($)).toBe('off plan: 2k of 4k tokens, 3 of 5 min')

  await turnOf($, clock, 't2', steps)
  await clock.settle()

  expect(await shareIn($)).toBe('off plan: 4.3k of 8k tokens, 6.3 of 10 min')
})

test("the rows of a subagent's earlier turn get no step numbers", async ($, on) => {
  const prompts: string[] = []
  const rows = [ran('Bash', 'Old work'), result, said('First report.'), ran('Bash', 'New work'), result, said('Second report.')]
  const clock = readsAs(on, rows, [reply([])], prompts)
  const steps = [{ answer: '', tools: ['Bash'], tokens: 10, ms: 10 }, { answer: 'Second report.', tools: [], tokens: 10, ms: 10 }]
  answerSteps(on, [...steps])

  await turnOf($, clock, 't1', steps, 'a1')
  await clock.settle()

  expect(prompts[0]).toContain('\n\nAGENT RAN: Bash: Old work\n\nAGENT: First report.\n\nS1 AGENT RAN: Bash: New work\n\nS2 AGENT: Second report.')
  expect(await shareIn($)).toBe('off plan: 0 of 20 tokens, 0 of 0 min')
})

test('a turn whose summary is unreadable is left out of the off plan share', async ($, on) => {
  const clock = readsAs(on, [said('Done.')], ['not json'], [])
  const steps = [{ answer: 'Done.', tools: [], tokens: 10, ms: 10 }]
  answerSteps(on, [...steps])

  await turnOf($, clock, 't1', steps)
  await clock.settle()

  expect(await shareIn($)).toBeUndefined()
})

test('a subagent that reports only through a tool is read with its steps', async ($, on) => {
  const prompts: string[] = []
  const clock = readsAs(on, [ran('Bash', 'Add a retry layer'), result, ran('SubagentHandback', 'Report')], [reply([{ kind: 'plan', text: 'Added a retry layer' }], [{ step: 1, percent: 100 }])], prompts)
  const steps = [{ answer: '', tools: ['Bash'], tokens: 100, ms: 60_000 }, { answer: '', tools: ['SubagentHandback'], tokens: 100, ms: 60_000 }]
  answerSteps(on, [...steps])

  await turnOf($, clock, 't1', steps, 'a1', 'Added it.')
  await clock.settle()

  expect(prompts[0]).toContain('S1 AGENT RAN: Bash: Add a retry layer\n\nS2 AGENT RAN: SubagentHandback: Report\n\nAGENT: Added it.')
  expect(await shareIn($)).toBe('off plan: 100 of 200 tokens, 1 of 2 min')
})

test('extra steps with no off plan entry in the list do not count as off plan', async ($, on) => {
  const clock = readsAs(on, [said('Done.')], [reply([{ kind: 'choice', text: 'Used zod' }], [{ step: 1, percent: 100 }])], [])
  const steps = [{ answer: 'Done.', tools: [], tokens: 100, ms: 60_000 }]
  answerSteps(on, [...steps])

  await turnOf($, clock, 't1', steps)
  await clock.settle()

  expect(await shareIn($)).toBe('off plan: 0 of 100 tokens, 0 of 1 min')
})

test('a turn without agent text is counted without a model call', async ($, on) => {
  const prompts: string[] = []
  const clock = readsAs(on, [ran('Bash', 'Read cart'), result], [], prompts)
  const steps = [{ answer: '', tools: ['Bash'], tokens: 100, ms: 60_000 }]
  answerSteps(on, [...steps])

  await turnOf($, clock, 't1', steps)
  await clock.settle()

  expect(prompts).toEqual([])
  expect(await shareIn($)).toBe('off plan: 0 of 100 tokens, 0 of 1 min')
})

test('a step that runs another tool beside a subagent keeps its time', async ($, on) => {
  const clock = readsAs(on, [said('Done.')], [reply([])], [])
  const steps = [{ answer: '', tools: ['Agent', 'Bash'], tokens: 100, ms: 120_000 }, { answer: 'Done.', tools: [], tokens: 100, ms: 60_000 }]
  answerSteps(on, [...steps])

  await turnOf($, clock, 't1', steps)
  await clock.settle()

  expect(await shareIn($)).toBe('off plan: 0 of 200 tokens, 0 of 3 min')
})

test("the time a subagent runs is not counted again in the step that started it", async ($, on) => {
  const clock = readsAs(on, [said('Report.')], [reply([{ kind: 'plan', text: 'Added a retry layer' }], [{ step: 1, percent: 100 }]), reply([])], [])
  const agentStep = { answer: '', tools: ['Agent'], tokens: 100, ms: 0 }
  const report = { answer: 'Report.', tools: [], tokens: 100, ms: 60_000 }
  answerSteps(on, [agentStep, report, report])

  await $.turn.start({ turnId: 't1', text: 'Fix the cart total' })
  await step($, clock, { turnId: 't1', index: 0 }, 0)
  await turnOf($, clock, 't2', [report], 'a1')
  await step($, clock, { turnId: 't1', index: 1 }, 60_000)
  await $.turn.complete({ turnId: 't1', answer: '', durationMs: 10, isAborted: false, reason: 'answer' })
  await clock.settle()

  expect(await shareIn($)).toBe('off plan: 100 of 300 tokens, 1 of 2 min')
})

const wrote = (command: string): SessionMessage => ({ role: 'assistant', text: '', toolUses: [{ tool_use_id: 'w', tool: 'Bash', input: { description: 'Write files', command } }] })

test('what the calls wrote reaches the model, a long one cut to the room that is left', async ($, on) => {
  const prompts: string[] = []
  const notebook: SessionMessage = { role: 'assistant', text: '', toolUses: [{ tool_use_id: 'n', tool: 'NotebookEdit', input: { notebook_path: 'a.ipynb', new_source: 'y = 1' } }] }
  const clock = readsAs(on, [notebook, wrote('echo small'), wrote('x'.repeat(60_000)), said('Done.')], [reply([])], prompts)

  await turnOf($, clock, 't1', [])
  await clock.settle()

  const read = prompts[0]!.split('The turn:\n')[1]!
  expect(read).toContain('DEVELOPER: Fix the cart total\n\nAGENT RAN: NotebookEdit: a.ipynb\n\nWROTE: y = 1\n\nAGENT RAN: Bash: Write files\n\nWROTE: echo small\n\nAGENT RAN: Bash: Write files\n\nWROTE: xxx')
  expect(read).toContain('x…\n\nAGENT: Done.')
  expect(read).toHaveLength(40_000)
})

test('what the calls wrote never pushes the text of the turn out', async ($, on) => {
  const prompts: string[] = []
  const clock = readsAs(on, [wrote('echo small'), said('y'.repeat(50_000))], [reply([])], prompts)

  await turnOf($, clock, 't1', [])
  await clock.settle()

  expect(prompts[0]!.split('The turn:\n')[1]).toBe('y'.repeat(40_000))
})
