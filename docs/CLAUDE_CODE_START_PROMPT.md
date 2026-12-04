# Claude Code start prompt

Use this as the first message in Claude Code, opened in `D:\projects\usage-metering-billing-engine` after copying this pack there.

```
Read these files fully, in order, before doing anything else:
1. CLAUDE.md
2. docs/PROGRESS.md
3. docs/DECISIONS.md
4. PRD.md
5. docs/ENGINEERING_SPEC.md
6. docs/ARCHITECTURE.md and docs/WORKFLOWS.md
7. docs/DATABASE.md and docs/API.md
8. docs/ROADMAP.md

Rules for this whole project:
- Follow CLAUDE.md exactly. The source-of-truth order and the "no hallucination" rules are mandatory.
- If something is not specified in those files, ask me instead of guessing.
- Never claim a command, test, or feature works unless you ran it and show the real output.
- Never invent versions, Stripe parameters, results, or screenshots.
- Work in LEARN mode: teach me each concept, then guide me step by step. Switch to BUILD mode only when I say "implement".
- One phase at a time. Stop and wait for my confirmation after each step and each phase.
- Use Windows PowerShell commands. Keep everything under D:\projects\usage-metering-billing-engine.

First task (do not write application code yet):
1. Summarize in under 15 lines what you understood: the project, the locked stack, the 13 invariants, and the current phase.
2. List any contradictions, gaps, or risks you found across the documents.
3. Ask me the open questions D-11, D-12 and D-13 from docs/DECISIONS.md.
4. Then give me the exact first task of Phase 1 (development environment): the explanation, the PowerShell commands to check Python 3.12, Git, and Docker Desktop on my machine, the expected output, and one verification exercise. Stop there and wait for me.
```
