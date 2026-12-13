import type { AgentInfo, On } from 'claude-code'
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
