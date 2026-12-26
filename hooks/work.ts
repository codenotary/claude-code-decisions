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
  const offPlan = new Set(found.decisions.filter(d => d.kind === 'plan').flatMap(d => d.steps ?? []))
  const sum = (some: readonly StepCost[], key: keyof StepCost) => some.reduce((total, cost) => total + cost[key], 0)
  const own = costs.filter((_, i) => offPlan.has(i + 1))

  return {
    tokens: work.tokens + sum(costs, 'tokens'),
    ms: work.ms + sum(costs, 'ms'),
    offPlanTokens: work.offPlanTokens + sum(own, 'tokens'),
    offPlanMs: work.offPlanMs + sum(own, 'ms'),
  }
}

const percent = (part: number, whole: number) => (part > 0 && part / whole < 0.01 ? 'under 1%' : `${Math.round((100 * part) / Math.max(whole, 1))}%`)

export const shareLine = (work: Work) => `off plan: ${percent(work.offPlanTokens, work.tokens)} of tokens, ${percent(work.offPlanMs, work.ms)} of time`
