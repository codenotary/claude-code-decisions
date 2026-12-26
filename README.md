# decisions: see what Claude Code decided without asking you

[![Claude Code plugin](https://img.shields.io/badge/Claude%20Code-plugin-lightgrey)](#install)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

In a long session, Claude Code and its subagents make dozens of small calls on their own. They skip a step of the plan, pick a library, wave off a linter warning or assume a value they could not check. You usually find out at review time, or not at all.

**decisions** keeps those calls in view. A row above the prompt counts them, and `/decisions` opens a pane with everything the agent settled by itself and everything it is waiting on you for. It only shows: it never interrupts the agent and never waits for an answer.

<!-- TODO: replace with a 10–15 s demo GIF (assets/demo.gif): agent works → counter appears → Show → [off plan] entry -->
<img src="assets/pane.png" alt="The Decisions pane" width="600">

## Install

Inside a Claude Code session:

```
/plugin marketplace add codenotary/claude-code-decisions
/plugin install decisions@claude-code-decisions
```

Then run `/reload-plugins` (or start a new session) and open the pane with `/decisions`. There is nothing to configure.

<details>
<summary>From a terminal instead</summary>

```
claude plugin marketplace add codenotary/claude-code-decisions
claude plugin install decisions@claude-code-decisions
```

</details>

> The install notes that one option is not set yet. That option is **Read turns with Haiku**, and it is on until you change it, so you can ignore the note.

## What you see

Here is an illustrative pane:

```
decisions v1.2.2
Turns are read by claude-haiku-5-5 [ Turn Haiku off ]

Needs you (1)
🙋 [needs you]  Approve adding STRIPE_SECRET_KEY to .env
                [ Answer ] [ Explain ] [ Dismiss ]

Decided by Agent (3)
off plan: 12k of 240k tokens, 6 of 58 min

[ All ] [ ⛔ off plan ] [ 🔀 choice ] [ 🔍 review ]

⛔ [off plan]   Skipped the migration test: the test DB was not reachable. — test-runner

🔀 [choice]     Used zod instead of yup for request validation.

🔍 [review]     Deferred 3 lint warnings in legacy/ as out of scope.

Settled (last 1)
✅ [needs you]  Which Node version to target
```

- **Needs you**: a decision, an answer, an approval, or something only you can do, such as a login, a key or access.
  - **Answer** quotes the entry in the prompt box so you can reply.
  - **Explain** adds "Explain what you mean." under the quote.
  - **Dismiss** settles the entry.
- **Decided by Agent**: what the agent settled without asking. The buttons above the list show one kind at a time. Each entry is marked with its kind:
  - ⛔ `[off plan]`: it left the approved plan or your request. It skipped, cut, added or reordered a step, changed the approach, or stopped early.
  - 🔀 `[choice]`: it picked one option among several, assumed something it could not check, or chose a default or a value.
  - 🔍 `[review]`: it accepted, rejected or deferred findings from a code review, a test run, a linter or another agent's report.
- **The off plan line**: how many of this session's output tokens and minutes, subagents included, went to work you did not ask for. Tests do not count as extra, and a turn Haiku could not read is left out. Time adds up the main session and every subagent, and includes running tools and waiting. Haiku names the steps and, when a step also did what you asked, how much of it was extra, so read the line as an estimate. The line is there only in Haiku mode.
- **Settled**: the last ten needs that were answered or are no longer needed.

An entry from a subagent ends with that subagent's description.

## Why

- **Subagents work out of sight.** Their reports are long, and the one line where they changed course is easy to miss.
- **Plans drift quietly.** An approved plan is only useful if you know when it was not followed.
- **Review gets faster.** You read a short list of decisions instead of the whole transcript.

## How it finds decisions

There are two modes. Switch between them with **Read turns with Haiku** in `/config`, or with the button on the second line of the pane.

| | Haiku reads every turn (default) | The agent records them itself |
|---|---|---|
| How | After each finished turn and each subagent report, Claude Haiku judges the turn and returns what to add and which needs are settled. | The agent gets a `record` tool and calls it when it decides something or needs you; so do subagents whose tool list includes it. |
| Extra model calls | One short Haiku call per turn | None, but the agent spends some of its own tokens calling `record` |
| Coverage | Catches decisions the agent didn't flag | The agent may leave out what it does not count as a decision, and a subagent without the tool records nothing |

In Haiku mode, Haiku receives the turn's text, the tools it ran and what it wrote through them, such as file contents and shell commands (up to 40,000 characters), your first request in the session, the latest approved plan, and the current list. It also receives the questions the agent asked with `AskUserQuestion` with your answers, and your last 20 answers and chat messages (each shortened, with the lines a chat message quotes with `>`, or else the end of the agent message it replies to), so that a choice you made is not listed as the agent's decision. Your answers are not shown in the pane.

## FAQ

**Does it slow the agent down or interrupt it?**
No. It runs after turns and only displays results. It never asks the agent or you anything. A one-off `claude -p` run waits a few seconds for the last Haiku call before it exits.

**How much does it cost?**
In the default mode, it makes one short Haiku call per turn. In `record` mode there is no Haiku call, but the agent spends some of its own tokens calling `record`.

**Does it work with subagents?**
Yes. In the default mode it reads every subagent report and labels each entry with the subagent it came from. In `record` mode, subagents that have the tool record their own entries.

## Update

<details>
<summary>Auto-update, manual update, in-pane button</summary>

Claude Code does not update plugins from this marketplace on its own until you turn that on. Run `/plugin`, open the **Marketplaces** tab, select `claude-code-decisions` and turn on auto-update. To update now instead:

```
claude plugin marketplace update claude-code-decisions
claude plugin update decisions@claude-code-decisions
```

Then run `/reload-plugins` in open sessions.

The plugin reads `.claude-plugin/plugin.json` from this repository's default branch on GitHub. It does this when a session starts and each time the pane opens. When that version is newer than the one the session runs, an **Update to …** button appears next to the version at the top of the pane. The button does all three steps for you.

</details>

## Develop

<details>
<summary>Run from a local clone, test, validate</summary>

```
git clone https://github.com/codenotary/claude-code-decisions.git
claude plugin marketplace add ./claude-code-decisions
claude plugin install decisions@claude-code-decisions
```

Claude Code reads the plugin straight from that folder, so an edit takes effect after `/reload-plugins`. To test and validate:

```
claude plugin test ./claude-code-decisions
claude plugin validate ./claude-code-decisions
```

</details>

Issues and PRs are welcome.

## License

MIT. See [LICENSE](LICENSE).

---

If **decisions** caught something your agent didn't tell you, a ⭐ helps other people find it.
