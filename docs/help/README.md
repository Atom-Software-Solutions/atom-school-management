# Atom help articles

Short task guides used as the **only** knowledge source for the in-app "Ask Atom" chat
(see `docs/SYSTEM_CHAT_PLAN.md`). Bundled by `scripts/build-help-index.ts` into
`src/assistant/help-index.json`.

## Format
```markdown
---
title: How to …                   # the question it answers
roles: [admin, teacher, bursar]   # who can do it (admin = SCHOOL_ADMIN)
route: /students                  # page to link to
keywords: [enrol, enroll, class]  # extra words users might type
---
1. Numbered steps using the exact menu, tab and button names.
```

## Rules
- Describe only what is on screen today. When a screen changes, update its article in the same PR.
- One task per file. Keep it short.
- If something can't be done in the app, say so and tell the user to ask support.
- Run `npm run help:build` after editing; the build fails on a malformed article.
