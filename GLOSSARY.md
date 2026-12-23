# Glossary

One meaning per word, for the code, the documentation and the screens. How these things behave is described in the [user guide](docs/user-guide.md).

## People and places

| Term | Meaning |
| --- | --- |
| **Site** | A location. A task belongs to one site, a person to one or several. |
| **Group** (also "team") | People of one site who share work. |
| **Role** | Super admin, manager, user or guest. |
| **Guest** | A read-only wall screen of one site, opened through a link. Not a person. |

## Tasks

| Term | Meaning |
| --- | --- |
| **Task** (task definition) | Recurring work: what has to be done, when, and by whom. |
| **Recurrence** | The rule of a task (`rrule`), followed either on schedule or from the last completion. |
| **Occurrence** | One due date of a task (`instanceDate`). Computed from the task: a row is stored only once something happened to it. |
| **Status** | What happened to an occurrence: Running, Validated (`SUCCESS`), Failed or Missing. |
| **Time window** | The hours in which the occurrence of a day is to be done. |
| **Grace period** (`dueOffset`) | Extra minutes after the end of the window before the occurrence is late. |
| **Override** | One occurrence moved to another day, or skipped. |
| **Closure** | Days a site, a team or everybody is off, apart from weekends and public holidays. |
| **Assignment** | The people and groups who do a task. |
| **Delegation** | A task handed to other people or groups for a period. |
| **Entrusted task** | A task assigned or delegated to the person, directly or through a group, on that day. |
| **Task template** | A saved definition, deployed to one or several sites. |

## Proof, alerts and follow-up

| Term | Meaning |
| --- | --- |
| **Checklist** | Steps answered when an occurrence is validated or reported as failed. |
| **Proof** | A photo given as the answer to a checklist step. |
| **Corrective action** | The follow-up of a failed occurrence. It can require the approval of a validator before it closes. |
| **Notification channel** | A destination set up once: e-mail, Slack, Teams, Telegram or web push. |
| **Task notification** | A channel attached to a task, with its own choice of events (failed, missed, reminder). |
| **Escalation** | A second alert when a missed or failed occurrence is still unresolved after a delay. |
| **Delivery receipt** | The trace that an alert was sent (`notifications` table), so that it is not sent twice. |

## Other

| Term | Meaning |
| --- | --- |
| **Todo** | A one-off item, private or collective. Not a task: it has no recurrence of the kind above and no status per occurrence. |
| **Kanban board** | Cards moved across columns, independent of tasks. |
| **API key** | Access for a program, limited to chosen sites and scopes. |
| **Schedule** | A record managed through `/api/schedules`. No occurrence is computed from it: see [ADR 0006](docs/adr/0006-kept-api-routes.md). |
