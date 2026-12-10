---
status: in progress
owner: Dana
due: 2026-12-19
tags: [project, launch]
---
# Goal
Ship the ACME store to the first 50 customers before the holidays.

## Plan
1. Freeze scope after the [[Meeting 2026-12-01|kickoff]].
2. Load test the checkout (see [[Runbook#Load test]]).
3. Go live, watch the dashboards, keep the [[Runbook#Rollback|rollback]] ready.

The flow is drawn in [[Launch Board.excalidraw]].

```ts
// Never shipped on a Friday.
const canShip = (d: Date): boolean => d.getDay() !== 5
```

> [!note] Back to [[Home]].
