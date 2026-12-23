# 0004. Notifications are decided per task and per channel

**Status:** accepted.

**Context.** Who must hear about a missed task depends on the task, not on the installation.

**Decision.** Each task carries its own channel rows, and each row says which events it fires on. There is no global on/off switch per event.

**Consequences.** Turning an alert off means editing the tasks concerned. A disabled channel, or an e-mail without recipient, is skipped with a warning in the log.
