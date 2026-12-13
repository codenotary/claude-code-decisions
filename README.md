# decisions

A Claude Code mod that keeps in view what Claude and its subagents decided on their own during a session, and what they need from you. It only shows: it never asks you anything and never waits for an answer.

<img src="assets/pane.png" alt="The Decisions pane" width="600">

## What it shows

A row above the prompt counts what needs you and what was decided, with a **Show** button. It appears once there is something to show.

`/decisions` opens the pane, which has three sections:

- **Needs you**: a decision, an answer, an approval or an action only you can take, such as a login, a key or access. Each entry has three buttons: **Answer** puts a quote of it in the prompt box for your reply, **Explain** adds "Explain what you mean." under that quote, and **Dismiss** settles it.
- **Decided by Agent**: what the agent settled without being asked, marked with its kind. The buttons above the list (**All**, **off plan**, **review**, **choice**, each with its count) show one kind at a time:
  - ⛔ `[off plan]`: it left the approved plan or your request. It skipped, cut, added or reordered a step, changed the approach or stopped early.
  - 🔍 `[review]`: it accepted, rejected or deferred findings of a code review, a test run, a linter or another agent's report.
  - 🔀 `[choice]`: it picked one option among several, assumed something it could not check, or chose a default or a value.
- **Settled**: the last ten needs that were answered or are no longer needed.

An entry from a subagent ends with the subagent's description.

## How it finds them

There are two ways. Switch between them with **Read turns with Haiku** in `/config`, or with the button next to the second line of the pane.

- **Haiku reads every turn** (the default). After each finished turn of the main session and after each subagent report, the mod sends Claude Haiku what it needs to judge that turn: the turn's text and the tools it ran (the last 40,000 characters), your first request in the session, the latest approved plan, and the current list. Haiku answers with what to add and which needs are settled. That is one short model call per turn.
- **The agent records them itself.** The mod gives the agent and its subagents a tool, `record`, which they call when they decide something on their own or need something from you. No other model is called. The agent can leave out what it does not count as a decision.

## Install

In a terminal:

```
claude plugin marketplace add codenotary/claude-code-decisions
claude plugin install decisions@claude-code-decisions
```

Or in a Claude Code session:

```
/plugin marketplace add codenotary/claude-code-decisions
/plugin install decisions@claude-code-decisions
```

New sessions load the mod on start. A session that is already open loads it after `/reload-plugins`. Then run `/decisions` to open the pane.

The install says that one option is not set yet. That option is **Read turns with Haiku**, and it is on until you change it, so there is nothing to configure.

## Update

Claude Code does not update plugins from this marketplace on its own until you turn it on: run `/plugin`, open the **Marketplaces** tab, select `claude-code-decisions` and turn on auto-update. To update now instead:

```
claude plugin marketplace update claude-code-decisions
claude plugin update decisions@claude-code-decisions
```

Then run `/reload-plugins` in open sessions. When a session starts and each time the pane opens, the mod reads `.claude-plugin/plugin.json` from this repository's default branch on GitHub; when its version is newer than the one the session runs, an **Update to …** button next to the version at the top of the pane does all three.

## Develop

To run the mod from your own clone, add the clone as the marketplace in place of the GitHub one:

```
git clone https://github.com/codenotary/claude-code-decisions.git
claude plugin marketplace add ./claude-code-decisions
claude plugin install decisions@claude-code-decisions
```

Claude Code reads the mod straight from that folder, so an edit takes effect after `/reload-plugins`. To test and check it:

```
claude plugin test ./claude-code-decisions
claude plugin validate ./claude-code-decisions
```

## License

MIT. See [LICENSE](LICENSE).
