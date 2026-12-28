<div align="center">

<img src=".claude-plugin/icon.png" alt="" width="96">

# decisions

**See what Claude Code decided without asking you.**

[![Claude Code plugin](https://img.shields.io/badge/Claude%20Code-plugin-lightgrey)](#install) [![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE) [![GitHub stars](https://img.shields.io/github/stars/codenotary/claude-code-decisions?style=flat&logo=github&label=stars)](https://github.com/codenotary/claude-code-decisions/stargazers)

[Install](#install) · [What's new](#whats-new) · [What you see](#what-you-see) · [How it works](#how-it-finds-decisions) · [FAQ](#faq)

</div>

In a long session, Claude Code and its subagents make dozens of small calls on their own. They skip a step of the plan, pick a library, wave off a linter warning. You usually find out at review time, or not at all.

**decisions** puts those calls in front of you. A row above the prompt keeps count, and `/decisions` opens the whole list, next to the questions that are waiting for you. It only shows: it never stops the agent and never waits for an answer.

<p align="center">
  <img src="assets/demo.gif" alt="Claude Code adds coupon codes and an admin page nobody asked for. The row above the prompt counts four decisions and one question. The pane lists them, shows how much work went off plan, filters them by kind, and the answered question moves to Settled." width="100%">
</p>
<p align="center"><sub>A real session, sped up. For the demo, the agent was told to add something extra.</sub></p>

## What's new

- **1.2.7 · Ignore a decision.** Every entry under Decided by Agent now has an **Ignore** button next to **Ask**. Pressing it hides both buttons and greys out the entry text, so you see which entries you have already read.
- **1.2.6 · Ask about a decision.** Every entry under Decided by Agent now has an **Ask** button. It quotes the entry in the prompt box, so you just type your question.
- **1.2.5 · See how much work went off plan.** One line in the pane adds up the tokens and minutes that went to work you did not ask for: `off plan: 12k of 240k tokens, 6 of 58 min`. Subagents count too. Tests don't: a test for the work you asked for is never extra.
- **1.2.4 · A subagent's task is not your request.** When Claude hands work to a subagent and slips in something you never asked for, that is now listed as Claude's decision, not taken for your words. ([#8](https://github.com/codenotary/claude-code-decisions/pull/8))
- **1.2.3 · Your answers stay yours.** What you picked in a question or wrote in the chat is no longer listed as the agent's decision. ([#7](https://github.com/codenotary/claude-code-decisions/pull/7))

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

**Needs you** is the list of things that wait for you: a decision, an approval, or something only you can do, such as a login or a key. Each one has three buttons:

- **Answer** quotes it in the prompt box, so you just type the reply.
- **Explain** quotes it and adds "Explain what you mean."
- **Dismiss** settles it without a word.

**Decided by Agent** is everything the agent settled by itself. The buttons above the list show one kind at a time:

| | Kind | The agent… | For example |
|---|---|---|---|
| ⛔ | <code>off&nbsp;plan</code> | left the approved plan or your request: skipped, cut, added or reordered a step, changed the approach, or stopped early | Skipped the migration test: the test DB was not reachable. |
| 🔀 | `choice` | picked one option among several, assumed something it could not check, or chose a default or a value | Used zod instead of yup for request validation. |
| 🔍 | `review` | accepted, rejected or deferred findings from a code review, a test run, a linter or another agent's report | Deferred 3 lint warnings in legacy/ as out of scope. |

An entry from a subagent ends with that subagent's description, so you know who did it.

**Ask** under an entry quotes it in the prompt box, so you just type your question. A quote of a subagent's entry starts with that subagent's description.

**Ignore** under an entry hides its Ask and Ignore buttons and greys out its text, so you can see which entries you have already read.

**The off plan line** says how many of the session's output tokens and minutes went to work you did not ask for. Read it as an estimate: Haiku names the steps and, when a step also did what you asked, how much of it was extra.

<details>
<summary>What exactly the off plan line counts</summary>

- Subagents are included. Time adds up the main session and every subagent, with running tools and waiting.
- Tests do not count as extra, and a turn Haiku could not read is left out.
- Extra steps count only once the list has an off plan entry.
- The line is there only in Haiku mode.

</details>

**Settled** keeps the last ten needs that were answered or are no longer needed.

## Where it helps

- **Subagents work out of sight.** Their reports are long, and the one line where they changed course is easy to miss.
- **Plans drift quietly.** An approved plan is only useful if you know when it was not followed.
- **Reviews start with the right questions.** You read a short list of decisions instead of the whole transcript.

## How it finds decisions

There are two modes. Switch between them with **Read turns with Haiku** in `/config`, or with the button on the second line of the pane.

| | Haiku reads every turn (default) | The agent records them itself |
|---|---|---|
| How | After each finished turn and each subagent report, Claude Haiku judges the turn and returns what to add and which needs are settled. | The agent gets a `record` tool and calls it when it decides something or needs you; so do subagents whose tool list includes it. |
| Extra model calls | One short Haiku call per turn | None, but the agent spends some of its own tokens calling `record` |
| Coverage | Catches decisions the agent didn't flag | The agent may leave out what it does not count as a decision, and a subagent without the tool records nothing |

In Haiku mode, Haiku gets:

- the turn's text, the tools it ran and what it wrote through them, such as file contents and shell commands (up to 40,000 characters);
- your first request in the session, the latest approved plan and the current list;
- the questions the agent asked with `AskUserQuestion` with your answers, and your last 20 answers and chat messages, each shortened. A chat message comes with the lines it quotes with `>`, or else with the end of the agent message it replies to.

The last part keeps a choice you made out of the agent's list. Your answers are not shown in the pane.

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

<p align="center">If <b>decisions</b> caught something your agent didn't tell you, a ⭐ helps other people find it.</p>
