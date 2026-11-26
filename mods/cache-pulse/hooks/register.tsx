// cache-pulse: a zero-token prompt-cache dashboard for your status line.
//
// HOW PROMPT CACHING WORKS (the 30-second version)
// Every message you send re-sends the WHOLE conversation to the model.
// The API keeps a "cache" of that conversation for a while (5 min or 1 h,
// counted from when the last request was SENT). While it's warm, re-reading
// the old part costs 0.1x a normal input token. Once it expires, the whole
// conversation has to be written to the cache again at 1.25x (5m) or 2x (1h).
// So a cold resend of a big chat costs ~12-20x what a warm one does.
//
// WHAT THIS MOD COSTS: nothing in tokens. It never calls the model and never
// adds text to the prompt. It only reads numbers the API already returned.

import type { Register } from 'claude-code'

// ---- Your rules (hard limits; the advisor below can say "hand over" sooner)
const HANDOVER_PCT = 30 // never go past this % of the context window
const HANDOVER_MSGS = 15 // ...or this many of your messages
const SOON_MSGS = 12 // start planning the handover here
const WARM_FRACTION = 0.25 // last 25% of the TTL shows as WARM, not HOT
const HANDOVER_NOTE = 2_000 // rough size of a handover summary, in tokens
const HORIZON = 5 // "will a fresh session pay for itself within this many messages?"

// ---- Price multipliers, relative to one normal input token ---------------
const READ = 0.1
const OUTPUT = 5 // output tokens cost 5x an input token on Claude models
const WRITE = { '5m': 1.25, '1h': 2 } as const
const TTL_MS = { '5m': 300_000, '1h': 3_600_000 } as const
const WARN_MS = { '5m': 60_000, '1h': 300_000 } as const // alert at 1 min / 5 min left
type Ttl = keyof typeof TTL_MS

// ---- What we remember (module variables: they reset on reload, that's ok)
let sentAt = 0 // when the last main-thread request went out
let ttl: Ttl = '5m' // conservative default until the API tells us
let prefix = 0 // tokens the last request sent as input (read + written + plain)
let output = 0 // tokens the model wrote in that response
let basePrefix = 0 // first request's size: system prompt + tools (fresh-session floor)
let window = 200_000 // context window of the model
let messages = 0 // how many prompts YOU sent this session
let isCompacted = false // compaction rewrites the prefix, so the cache is gone
let lastMsgCost = 0 // what your last message really cost, all its requests summed
let msgCosts: number[] = [] // every message's cost, to spot a heavy one
let ctxAtPrompt: number[] = [] // context size when each message was sent
let warnedFor = 0 // expiry alert shown for this cache window already
let inFlight = 0 // main-thread requests out right now: the cache is being used, it can't lapse
// session totals, for the /cache report
let totRead = 0
let totWrite = 0
let totWriteCost = 0
let totInput = 0
let totOutput = 0

const k = (n: number) =>
  n >= 10_000 ? `${Math.round(n / 1000)}k` : `${(n / 1000).toFixed(1)}k`
const clock = (ms: number) => {
  const s = Math.max(0, Math.ceil(ms / 1000))
  const m = Math.floor(s / 60)
  return m >= 60
    ? `${Math.floor(m / 60)}h${String(m % 60).padStart(2, '0')}m`
    : `${m}:${String(s % 60).padStart(2, '0')}`
}
const median = (xs: number[]) => {
  if (xs.length === 0) return 0
  const s = [...xs].sort((a, b) => a - b)
  return s[Math.floor(s.length / 2)] ?? 0
}

type State = 'NONE' | 'HOT' | 'WARM' | 'COLD'
type Level = 'ok' | 'plan' | 'now'
type Advice = { level: Level; short: string; why: string[] }

// ---- THE ADVISOR -----------------------------------------------------------
// Why a long chat gets expensive: every message re-reads the whole history.
// A fresh session re-reads only the system prompt + a short handover note,
// but you pay once to start it (writing that small prefix + the handover
// message itself). So: hand over when the per-message saving pays back that
// one-time cost within a few messages. Pure arithmetic, zero tokens.
function advise(state: State, leftMs: number): Advice {
  const w = WRITE[ttl]
  const ctx = prefix + output
  const pct = Math.round((ctx / window) * 100)
  const fresh = basePrefix + HANDOVER_NOTE
  const why: string[] = []

  // 1. What one more message costs here vs in a fresh session (warm reads).
  const savingPerMsg = Math.max(0, (ctx - fresh) * READ)
  // 2. The one-time cost to switch: the handover message in THIS session
  //    (cold if the cache expired!) plus writing the new session's prefix.
  const handoverMsg = (state === 'COLD' ? ctx * w : ctx * READ) + HANDOVER_NOTE * OUTPUT
  const switchCost = handoverMsg + fresh * w
  const breakEven = savingPerMsg > 0 ? switchCost / savingPerMsg : Infinity
  why.push(
    `each message here re-reads ≈${k(ctx)}; a fresh session would re-read ≈${k(fresh)}`,
    `switching costs ≈${k(switchCost)} once, saves ≈${k(savingPerMsg)}/msg → pays back in ${
      Number.isFinite(breakEven) ? `${Math.ceil(breakEven)} msgs` : 'never (chat still small)'
    }`,
  )

  // 3. How fast this chat grows, to forecast when it hits your limit.
  const growth =
    ctxAtPrompt.length >= 3
      ? ((ctxAtPrompt[ctxAtPrompt.length - 1] ?? 0) - (ctxAtPrompt[1] ?? 0)) / (ctxAtPrompt.length - 2)
      : 0
  const toLimit = growth > 0 ? Math.floor(((HANDOVER_PCT / 100) * window - ctx) / growth) : Infinity
  if (Number.isFinite(toLimit)) {
    why.push(`grows ≈${k(growth)}/msg → about ${Math.max(0, toLimit)} msgs until ${HANDOVER_PCT}%`)
  }

  // 4. Was the last message unusually heavy (huge file read, big tool output)?
  const med = median(msgCosts.slice(0, -1))
  if (msgCosts.length >= 3 && lastMsgCost > med * 2.5 && lastMsgCost > 20_000) {
    why.push(`last message cost ${(lastMsgCost / med).toFixed(1)}× your usual: big tool output?`)
  }

  // ---- verdict, strongest reason first
  if (pct >= HANDOVER_PCT || messages >= HANDOVER_MSGS) {
    return { level: 'now', short: '🔁 handover now (limit)', why: [`hit your limit (${pct}%, ${messages} msgs)`, ...why] }
  }
  if (breakEven <= HORIZON) {
    return { level: 'now', short: `🔁 handover pays off in ${Math.ceil(breakEven)} msgs`, why }
  }
  const nearLimit = messages >= SOON_MSGS || toLimit <= 2 || breakEven <= HORIZON * 2
  if (nearLimit && state !== 'COLD') {
    // The key trick: a handover message sent while WARM is cheap; after
    // expiry the handover message itself pays the full rewrite.
    const lose = ctx * w - ctx * READ
    return {
      level: 'plan',
      short: `⏳ hand over while warm (saves ≈${k(lose)})`,
      why: [`you are close to switching; doing it after expiry costs ≈${k(lose)} more`, ...why],
    }
  }
  if (nearLimit) return { level: 'plan', short: '⏳ handover soon', why }
  return { level: 'ok', short: state === 'WARM' ? 'send soon' : '', why }
}

type View = {
  state: State
  leftMs: number
  warmCost: number
  coldCost: number
  pct: number
  advice: Advice
}

function compute(now: number): View {
  const w = WRITE[ttl]
  const context = prefix + output
  const leftMs = sentAt + TTL_MS[ttl] - now
  const pct = Math.round((context / window) * 100)
  // Warm: old part read cheaply, only the new part (last answer) is written.
  const warmCost = prefix * READ + output * w
  // Cold: everything written to the cache again.
  const coldCost = context * w

  let state: State = 'NONE'
  if (sentAt > 0) {
    if (isCompacted || leftMs <= 0) state = 'COLD'
    else if (leftMs <= TTL_MS[ttl] * WARM_FRACTION) state = 'WARM'
    else state = 'HOT'
  }
  return { state, leftMs, warmCost, coldCost, pct, advice: advise(state, leftMs) }
}

// One short line under the prompt. `isWorking`: Claude is busy on your message.
function line(v: View, isWorking = false): string {
  const last = lastMsgCost > 0 ? ` · last ≈${k(lastMsgCost)}` : ''
  const ctx = `ctx ${v.pct}% · msg ${messages}/${HANDOVER_MSGS}${last}`
  // A request is out: it reads (and so refreshes) the cache. No countdown.
  if (inFlight > 0 && v.state !== 'NONE') return `🔥 HOT · replying (cache refreshed) · ${ctx}`
  if (v.state === 'NONE') return '⚪ cache: waiting for first reply'
  // Busy but no request out: a tool is running, and the cache CAN expire now.
  const tail = (v.advice.short ? ` · ${v.advice.short}` : '') + (isWorking ? ' · tool running' : '')
  if (v.state === 'COLD') {
    return `🧊 COLD (${isCompacted ? 'compacted' : 'expired'}) · next ≈${k(v.coldCost)} · ${ctx}${tail}`
  }
  const dot = v.state === 'HOT' ? '🔥 HOT' : '🌤 WARM'
  return `${dot} ${clock(v.leftMs)} · next ≈${k(v.warmCost)} (cold ≈${k(v.coldCost)}) · ${ctx}${tail}`
}

function report(): string[] {
  const allIn = totRead + totWrite + totInput
  if (allIn === 0) return []
  const withCache = totInput + totRead * READ + totWriteCost
  const saved = allIn - withCache // without caching every input token costs 1x
  return [
    'This session so far:',
    `  cache hit rate  ${Math.round((totRead / allIn) * 100)}%  (${k(totRead)} of ${k(allIn)} input served from cache)`,
    `  input cost      ≈ ${k(withCache)} with cache vs ≈ ${k(allIn)} without`,
    `  ${saved >= 0 ? 'saved' : 'extra'}           ≈ ${k(Math.abs(saved))} token-equivalents`,
    `  output          ${k(totOutput)} tokens`,
  ]
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    sentAt = prefix = output = basePrefix = messages = lastMsgCost = warnedFor = 0
    totRead = totWrite = totWriteCost = totInput = totOutput = 0
    msgCosts = []
    ctxAtPrompt = []
    isCompacted = false
    ttl = '5m'
    // Clear the notice an older version of this mod pinned (it kept its ⚠ line).
    $.ui.status(undefined)

    await $.command.register({
      name: 'cache',
      description: 'Explain the prompt cache, costs and handover advice (free, no tokens)',
    })

    // Repaint once a second. Local only: no tokens, no network.
    $.clock.every(1000, () => {
      $.ui.invalidate('ui.render') // redraw the status-line row below
      void $.clock.now().then(now => {
        const v = compute(now)
        // One heads-up per cache window, shortly before it expires.
        if (inFlight === 0 && (v.state === 'HOT' || v.state === 'WARM') && v.leftMs <= WARN_MS[ttl] && warnedFor !== sentAt) {
          warnedFor = sentAt
          $.ui.toast(
            `⏰ Cache expires in ${clock(v.leftMs)}: next message ≈${k(v.warmCost)} now, ≈${k(v.coldCost)} after`,
            { timeoutMs: 10_000 },
          )
        }
      })
    })

    return next(e)
  })

  // The line lives in the terminal's status-line row under the prompt: dim,
  // one row, no ⚠ (that marker is for notices). A status line of your own,
  // if you ever set one, stays and ours goes under it.
  on('ui.render', { component: 'StatusLine' }, async ($, e, next) => {
    const { Box, Text } = $.ui.resolve(e)
    const ours = <Text dimColor>{line(compute(await $.clock.now()), e.props.isWorking)}</Text>
    if (!e.props.text) return ours
    return (
      <Box flexDirection="column">
        {await next(e)}
        {ours}
      </Box>
    )
  })

  // Each message YOU send: close the previous message's tally, start a new one.
  on('prompt.submit', ($, e, next) => {
    // Only what a person typed counts: not slash commands, hidden prompts,
    // or background-task notifications.
    const isTyped = ['composer', 'bridge', 'sdk'].includes(e.origin.kind)
    if (!isTyped || e.command !== undefined || e.isMeta === true) return next(e)
    if (lastMsgCost > 0) msgCosts = [...msgCosts, lastMsgCost].slice(-30)
    messages += 1
    lastMsgCost = 0
    ctxAtPrompt = [...ctxAtPrompt, prefix + output]
    return next(e)
  }).catch(($, e, next) => next(e))

  // Every model request of the main conversation. Subagents have their own
  // cache, so we skip them (e.agentId is set for subagents).
  on('turn.step', async function* ($, e, next) {
    const at = await $.clock.now()
    const isMain = e.agentId === undefined
    if (isMain) inFlight += 1
    let result
    try {
      result = yield* next(e)
    } finally {
      if (isMain) inFlight -= 1 // done, failed or interrupted
    }
    const u = result.usage
    if (e.agentId === undefined && u !== null) {
      sentAt = at
      prefix = u.input_tokens + u.cache_read_input_tokens + u.cache_creation_input_tokens
      output = u.output_tokens
      if (basePrefix === 0) basePrefix = prefix
      isCompacted = false
      // The API tells us which lifetime it wrote. Only reads? Keep the last one.
      if ((u.ephemeral_1h_input_tokens ?? 0) > 0) ttl = '1h'
      else if ((u.ephemeral_5m_input_tokens ?? 0) > 0) ttl = '5m'

      // Price this request exactly as the API counted it.
      // One message can be many requests (each tool call adds one).
      const w1h = u.ephemeral_1h_input_tokens ?? 0
      const w5m = u.ephemeral_5m_input_tokens ?? u.cache_creation_input_tokens - w1h
      const writeCost = w5m * WRITE['5m'] + w1h * WRITE['1h']
      lastMsgCost += u.input_tokens + u.cache_read_input_tokens * READ + writeCost + u.output_tokens * OUTPUT
      totRead += u.cache_read_input_tokens
      totWrite += u.cache_creation_input_tokens
      totWriteCost += writeCost
      totInput += u.input_tokens
      totOutput += u.output_tokens

      const usage = await $.session.usage() // free: no breakdown requested
      window = usage.context.window || window
    }
    return result
  })

  on('session.compact', async ($, e, next) => {
    const r = await next(e)
    isCompacted = true
    return r
  }).catch(($, e, next) => next(e))

  // /cache: the full picture. isTextDisplayOnly keeps it out of every
  // request, so running it costs zero tokens.
  on('command.run', { command: 'cache' }, async $ => {
    const v = compute(await $.clock.now())
    if (v.state === 'NONE') {
      return { text: 'No reply yet this session, so there is no cache to measure.', isTextDisplayOnly: true }
    }
    const verdict = { ok: '✅ keep going', plan: '⏳ plan your handover', now: '🔁 hand over now' }
    const text = [
      `Cache: ${v.state}${v.state !== 'COLD' ? `, ${clock(v.leftMs)} left (TTL ${ttl})` : ''}`,
      `Conversation: ${k(prefix + output)} tokens (${v.pct}% of ${k(window)}) · your messages: ${messages}`,
      '',
      'Next message, in normal-input-token equivalents:',
      `  while warm  ≈ ${k(v.warmCost)}   (old part read at 0.1×)`,
      `  if cold     ≈ ${k(v.coldCost)}   (everything rewritten at ${WRITE[ttl]}×)`,
      `Your last message cost ≈ ${k(lastMsgCost)} (output counted at ${OUTPUT}×)`,
      '',
      `Advice: ${verdict[v.advice.level]}`,
      ...v.advice.why.map(r => `  · ${r}`),
      '',
      ...report(),
      '',
      "(Estimates from the API's own token counts; not a bill.)",
    ].join('\n')
    return { text, isTextDisplayOnly: true }
  })
}
