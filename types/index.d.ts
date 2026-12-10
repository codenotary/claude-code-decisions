export type DecisionKind = 'plan' | 'review' | 'choice'

export type SummaryItem = {
  id: number
  kind: DecisionKind | 'need'
  text: string
  who: string
  isResolved: boolean
}

export type PendingTurn = {
  id: number
  turn: string
  who: string
}

declare module 'claude-code' {
  interface PluginState {
    decisions: {
      items: Shaped<SummaryItem[]>
      ask: string
      plan: string
      model: string
      pending: Shaped<PendingTurn[]>
    }
  }
}
