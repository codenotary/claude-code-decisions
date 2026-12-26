import type { StepCost, Work } from '../types'
import type { Found, Row } from './summary'

/** `until` is set on a step that starts a subagent: the subagent's own turn counts the time it runs. */
export type Step = { answer: string; uses: number; tokens: number; at: number; until?: number }

export const NO_WORK: Work = { tokens: 0, ms: 0, offPlanTokens: 0, offPlanMs: 0 }

/** The step each row belongs to, from 1, or 0. Matched from the end: the rows of an agent also hold its earlier turns. */
export function stepNumbers(rows: readonly Row[], steps: readonly Step[]): number[] {
  const numbers = rows.map(() => 0)
  let at = steps.length - 1
  let left = steps[at]?.uses ?? 0
  for (let i = rows.length - 1; i >= 0; i--) {
    const { role, text, toolUses = [] } = rows[i]!
    if (role !== 'assistant') continue
    if (toolUses.length > 0) {
      while (at >= 0 && left === 0) left = steps[--at]?.uses ?? 0
      if (at < 0) break
      left = Math.max(0, left - toolUses.length)
      numbers[i] = at + 1
    } else if (text.trim() !== '') {
      const found = steps.slice(0, at + 1).findLastIndex(step => step.answer.includes(text.trim()))
      if (found < 0) continue
      if (found < at) left = steps[found]!.uses
      at = found
      numbers[i] = at + 1
    }
  }

  return numbers
}

export function costsOf(steps: readonly Step[], end: number): StepCost[] {
  return steps.map(({ tokens, at, until }, i) => ({ tokens, ms: (until ?? steps[i + 1]?.at ?? end) - at }))
}

export function addTurn(work: Work, costs: readonly StepCost[], found: Found): Work {
  const named = found.decisions.filter(d => d.kind === 'plan').flatMap(d => d.steps ?? [])
  const parts = costs.map((_, i) => Math.min(100, named.filter(one => one.step === i + 1).reduce((total, one) => total + one.part, 0)))
  const all = (key: keyof StepCost) => costs.reduce((total, cost) => total + cost[key], 0)
  const offPlan = (key: keyof StepCost) => Math.round(costs.reduce((total, cost, i) => total + (cost[key] * parts[i]!) / 100, 0))

  return {
    tokens: work.tokens + all('tokens'),
    ms: work.ms + all('ms'),
    offPlanTokens: work.offPlanTokens + offPlan('tokens'),
    offPlanMs: work.offPlanMs + offPlan('ms'),
  }
}

const short = (value: number) => String(value < 10 ? Math.round(value * 10) / 10 : Math.round(value))
const tokens = (count: number) => (count < 1000 ? String(count) : count < 1_000_000 ? `${short(count / 1000)}k` : `${short(count / 1_000_000)}M`)

export const spentLine = (work: Work) => `off plan: ${tokens(work.offPlanTokens)} of ${tokens(work.tokens)} tokens, ${short(work.offPlanMs / 60_000)} of ${short(work.ms / 60_000)} min`
