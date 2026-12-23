# 0006. Routes without effect or in double are kept for now

**Status:** accepted, to be revisited at a major version.

**Context.** Two sets of routes remain from earlier designs. `/api/schedules` stores schedules that no occurrence is computed from: the recurrence of a task is its own `rrule`. API keys are served both under `/api/auth/api-keys`, which the web application uses, and under `/api/settings/api-keys`.

**Decision.** Neither is removed: programs outside Taskmaster may call them, and nothing tells which ones do.

**Consequences.** A change to API keys must be made for both sets of routes. New features do not build on schedules. Removing either one is announced in the changelog, in a major version.
