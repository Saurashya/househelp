# Project agent config — househelp

Skill routing for all work in this repo. Follow exactly.

## Context / memory
- **graphify**: convert new code, docs, PRD into knowledge graph before deep analysis on unfamiliar areas. Use for "what does X do", architecture questions.
- **claude-mem**: project memory across sessions. Passive — builds automatically. Use `mem-search` to check if a problem was solved before.

## Communication / build style
- **caveman**: terse output, all sessions. Code/commits/PRs stay normal prose.
- **ponytail**: before AND after writing code. Before — pick smallest correct approach (ladder: skip / reuse / stdlib / native / existing dep / one-line / minimal code). After — check output against ladder, cut unrequested abstractions.

## UI/UX work
Combine all three for any frontend/design task:
- **ui-ux-pro-max**: styles, palettes, font pairings, component build/review, stack-specific (Next.js/Tailwind here).
- **taste-skill**: (not found installed — flag below).
- **impeccable**: UX critique, hierarchy, a11y, responsive, copy, design-token polish.

## Docs lookup
- **context7 (find-docs)**: before writing code against any library/framework/SDK/CLI, fetch current docs — don't trust training data for API syntax, config, versions. Applies mid-task too, not just planning.

## General engineering
- **superpowers**: use per-task —
  - brainstorming before any new feature/creative work
  - systematic-debugging before any bug fix
  - writing-plans / executing-plans for multi-step tasks
  - test-driven-development for logic-heavy code
  - requesting-code-review / receiving-code-review before merge

## Order of operations
1. graphify/claude-mem for context
2. superpowers:brainstorming or systematic-debugging to scope
3. ponytail (before) to pick approach
4. ui-ux-pro-max + impeccable (+taste-skill) if UI touched
5. context7/find-docs for any library API involved
6. write code
7. ponytail (after) to check for bloat
8. superpowers:requesting-code-review before merge
