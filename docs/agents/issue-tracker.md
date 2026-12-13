# Issue tracker — Local Markdown

Issues and specs for this repo live as Markdown files in `.scratch/`.

## Conventions

- Use one directory per feature, `.scratch/<feature-slug>/`.
- Put the spec at `.scratch/<feature-slug>/spec.md`.
- Give each implementation ticket its own file at `.scratch/<feature-slug>/issues/<NN>-<slug>.md`, numbered from `01`.
- Record triage state in a `Status:` line near the top. Use the strings in [triage-labels.md](triage-labels.md).
- Append discussion under a `## Comments` heading.

## When a skill says “publish to the issue tracker”

Create the appropriate file under `.scratch/<feature-slug>/`. Create the directory if needed.

## When a skill says “fetch the relevant ticket”

Read the referenced file. The user will usually supply its path or ticket number.

## Wayfinding operations

- **Map** — `.scratch/<effort>/map.md` holds the Notes, Decisions-so-far, and Fog sections.
- **Child ticket** — `.scratch/<effort>/issues/<NN>-<slug>.md`, numbered from `01`, with the question in the body. Record its type (`research`, `prototype`, `grilling`, or `task`) in `Type:` and its Wayfinder state (`claimed` or `resolved`) in `Status:`.
- **Blocking** — List blockers in `Blocked by: NN, NN` near the top. The ticket is unblocked when every listed ticket is `resolved`.
- **Frontier** — Pick the first open, unblocked, and unclaimed child ticket in number order.
- **Claim** — Save `Status: claimed` before starting work.
- **Resolve** — Append the answer under `## Answer`, set `Status: resolved`, and append a short summary and link to the map’s Decisions-so-far section.
