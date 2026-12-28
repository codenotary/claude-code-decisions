export type DecisionKind = 'plan' | 'review' | 'choice'

export type SummaryItem = {
  id: number
  kind: DecisionKind | 'need'
  text: string
  who: string
  isResolved: boolean
  isIgnored?: boolean
}

/** What one step of a turn took: the tokens the model wrote and the time until the next step. */
export type StepCost = { tokens: number; ms: number }

export type Work = { tokens: number; ms: number; offPlanTokens: number; offPlanMs: number }

export type PendingTurn = {
  id: number
  turn: string
  who: string
  answers?: string[]
  costs?: StepCost[]
}

declare module 'claude-code' {
  interface PluginState {
    decisions: {
      items: Shaped<SummaryItem[]>
      ask: string
      plan: string
      answers: string[]
      model: string
      pending: Shaped<PendingTurn[]>
      work: Shaped<Work>
    }
  }
}
