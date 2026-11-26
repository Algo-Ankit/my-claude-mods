import { expect, mock, test } from 'claude-code/testing'
import type { TestBody } from 'claude-code/testing'
import type { On, TurnUsage } from 'claude-code'

type Dollar = Parameters<TestBody>[0]

// The test's hooks stand for Claude Code itself, beneath the mod.
function engine(on: On, $: Dollar) {
  const clock = mock.clock(on, { now: 1_000_000 })
  const status: (string | undefined)[] = []
  const toasts: string[] = []
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('command.register', () => ({ value: { command: 'cache' } }))
  on('ui.status', (_, e) => {
    status.push(e.text)
    return { value: undefined }
  })
  on('ui.toast', (_, e) => {
    toasts.push(e.text)
    return { value: undefined }
  })
  on('session.usage', () => ({
    value: { startedAt: 0, context: { window: 1_000_000 }, rateLimits: [] },
  }))
  on('prompt.submit', (_, e) => ({ text: e.text }))
  const w = {
    clock,
    status,
    toasts,
    nextUsage: null as TurnUsage | null,
    hold: null as Promise<void> | null,
    isWorking: false,
    last: () => drawnLine($, w.isWorking),
  }
  on('turn.step', async function* (_, e) {
    if (w.hold) await w.hold
    return { turnId: e.turnId, index: e.index, answer: 'ok', toolUses: [], stopReason: 'end_turn' as const, usage: w.nextUsage }
  })
  return w
}

// Reads the line exactly as the terminal's status-line row draws it.
const STATUS_ROW = {
  plugin: 'cache-pulse',
  component: 'StatusLine',
  props: { text: null, isManaged: false, isWorking: false, maxRows: 5, columns: 160 },
  surface: 'terminal',
} as const
async function drawnLine($: Dollar, isWorking = false): Promise<string> {
  const ui = await $.ui.mount({ ...STATUS_ROW, props: { ...STATUS_ROW.props, isWorking } })
  const text = (await ui.find({ type: 'Text' }))?.text ?? ''
  await ui.unmount()
  return text
}

// One model reply with these token counts, as the API reports them.
async function reply($: Dollar, w: ReturnType<typeof engine>, usage: Partial<TurnUsage>, agentId?: string) {
  w.nextUsage = {
    input_tokens: 0,
    output_tokens: 0,
    cache_read_input_tokens: 0,
    cache_creation_input_tokens: 0,
    model: 'claude-test',
    ...usage,
  }
  const stream = $.turn.step({ turnId: 't1', index: 0, model: 'claude-test', messageCount: 1, agentId })
  for await (const _ of stream) {
    // drain
  }
  return stream.result
}

test('after one reply with a 1-hour cache write, the line says HOT with ~59 min left', async ($, on) => {
  const w = engine(on, $)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await reply($, w, {
    input_tokens: 10,
    cache_creation_input_tokens: 30_000,
    ephemeral_1h_input_tokens: 30_000,
    ephemeral_5m_input_tokens: 0,
    output_tokens: 500,
  })
  await w.clock.advance(60_000) // one minute later

  expect(await w.last()).toMatch(/^🔥 HOT 59:00/)
  // Drawn in the status-line row; the only notice call is the one that clears.
  expect(w.status).toEqual([undefined])
})

test('counts your messages and prices the last one from the real token counts', async ($, on) => {
  const w = engine(on, $)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await $.prompt.submit({ text: 'plan it', origin: { kind: 'composer' } } as never)
  await reply($, w, { cache_creation_input_tokens: 20_000, ephemeral_1h_input_tokens: 20_000, ephemeral_5m_input_tokens: 0, output_tokens: 1_000 })
  await $.prompt.submit({ text: 'build it', origin: { kind: 'composer' } } as never)
  await reply($, w, {
    input_tokens: 100,
    cache_read_input_tokens: 20_000,
    cache_creation_input_tokens: 1_500,
    ephemeral_1h_input_tokens: 1_500,
    ephemeral_5m_input_tokens: 0,
    output_tokens: 800,
  })
  await w.clock.advance(60_000)

  expect(await w.last()).toBe('🔥 HOT 59:00 · next ≈3.8k (cold ≈45k) · ctx 2% · msg 2/15 · last ≈9.1k')
})

test('only messages you type count: not slash commands, hidden prompts or task notifications', async ($, on) => {
  const w = engine(on, $)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await $.prompt.submit({ text: 'hi', origin: { kind: 'composer' } } as never)
  await $.prompt.submit({ text: '/reload-plugins', origin: { kind: 'composer' }, command: { name: 'reload-plugins' } } as never)
  await $.prompt.submit({ text: 'meta', origin: { kind: 'composer' }, isMeta: true } as never)
  await $.prompt.submit({ text: 'task done', origin: { kind: 'task-notification' } } as never)
  await reply($, w, { cache_creation_input_tokens: 20_000, ephemeral_1h_input_tokens: 20_000, ephemeral_5m_input_tokens: 0 })
  await w.clock.advance(1_000)

  expect(await w.last()).toContain('msg 1/15')
})

test('a 5-minute cache goes WARM in its last 75 s, warns once, then goes COLD', async ($, on) => {
  const w = engine(on, $)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await reply($, w, { cache_creation_input_tokens: 10_000, ephemeral_5m_input_tokens: 10_000, ephemeral_1h_input_tokens: 0 })

  await w.clock.advance(240_000) // 4:00 later
  expect(await w.last()).toBe('🌤 WARM 1:00 · next ≈1.0k (cold ≈13k) · ctx 1% · msg 0/15 · last ≈13k · send soon')
  expect(w.toasts).toEqual(['⏰ Cache expires in 1:00: next message ≈1.0k now, ≈13k after'])

  await w.clock.advance(60_000) // 5:00 later
  expect(await w.last()).toBe('🧊 COLD (expired) · next ≈13k · ctx 1% · msg 0/15 · last ≈13k')
  expect(w.toasts.length).toBe(1)
})

test("a subagent's reply does not move the main chat's cache timer", async ($, on) => {
  const w = engine(on, $)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await reply($, w, { cache_creation_input_tokens: 10_000, ephemeral_5m_input_tokens: 10_000, ephemeral_1h_input_tokens: 0 })
  await w.clock.advance(120_000)
  await reply($, w, { cache_creation_input_tokens: 50_000, ephemeral_1h_input_tokens: 50_000, ephemeral_5m_input_tokens: 0 }, 'sub-1')
  await w.clock.advance(1_000)

  expect(await w.last()).toMatch(/^🔥 HOT 2:59 · next ≈1\.0k/)
})

// Sends `n` typed messages; the first reply writes 20k, later ones read `ctx`.
async function chat($: Dollar, w: ReturnType<typeof engine>, n: number, ctx: number) {
  for (let i = 0; i < n; i++) {
    await $.prompt.submit({ text: `msg ${i}`, origin: { kind: 'composer' } } as never)
    await reply(
      $,
      w,
      i === 0
        ? { cache_creation_input_tokens: 20_000, ephemeral_1h_input_tokens: 20_000, ephemeral_5m_input_tokens: 0 }
        : { cache_read_input_tokens: ctx },
    )
  }
  await w.clock.advance(1_000)
}

test('at 15 typed messages it says hand over now', async ($, on) => {
  const w = engine(on, $)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await chat($, w, 15, 30_000)
  expect(await w.last()).toMatch(/· 🔁 handover now \(limit\)$/)
})

test('near your limit with a warm cache, it says hand over while warm and what waiting costs', async ($, on) => {
  const w = engine(on, $)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await chat($, w, 12, 100_000)
  expect(await w.last()).toMatch(/· ⏳ hand over while warm \(saves ≈190k\)$/)
})

test('a big chat early on: hand over when a fresh session pays back within 5 messages', async ($, on) => {
  const w = engine(on, $)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await chat($, w, 3, 250_000)
  expect(await w.last()).toMatch(/· 🔁 handover pays off in 4 msgs$/)
})

test('a small young chat gets no advice', async ($, on) => {
  const w = engine(on, $)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await chat($, w, 3, 25_000)
  expect(await w.last()).toMatch(/· msg 3\/15 · last ≈[\d.]+k$/)
})

test('on start it clears any notice an older version pinned, so only one line shows', async ($, on) => {
  const w = engine(on, $)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  expect(w.status).toEqual([undefined])
})

test('while Claude is replying, no countdown: the cache is being refreshed', async ($, on) => {
  const w = engine(on, $)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await reply($, w, { cache_creation_input_tokens: 10_000, ephemeral_5m_input_tokens: 10_000, ephemeral_1h_input_tokens: 0 })

  // A long reply: the request goes out at 3:00 and takes 3 minutes.
  await w.clock.advance(180_000)
  let release = () => {}
  w.hold = new Promise<void>(r => (release = r))
  w.isWorking = true
  const replying = reply($, w, { cache_read_input_tokens: 10_000 })
  await w.clock.advance(180_000) // 6:00, past the old 5:00 expiry
  expect(await w.last()).toMatch(/^🔥 HOT · replying \(cache refreshed\) · /)
  expect(w.toasts).toEqual([]) // no "expires soon" popup mid-reply

  // Reply done at 6:00: the countdown restarts from when it was sent (3:00).
  release()
  w.hold = null
  await replying
  w.isWorking = false
  await w.clock.advance(0)
  expect(await w.last()).toMatch(/^🔥 HOT 2:00 /)
})

test('while a tool runs between replies, the countdown continues and says so', async ($, on) => {
  const w = engine(on, $)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await reply($, w, { cache_creation_input_tokens: 10_000, ephemeral_5m_input_tokens: 10_000, ephemeral_1h_input_tokens: 0 })
  w.isWorking = true // e.g. a long test run: no request in flight
  await w.clock.advance(60_000)
  expect(await w.last()).toMatch(/^🔥 HOT 4:00 .*· tool running$/)
})
