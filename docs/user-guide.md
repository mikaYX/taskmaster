# User guide

Day-to-day use of Taskmaster: the task board, validating and reporting tasks, checklists, corrective actions, delegations, the Todo module and the analytics.

## Concepts

- A **task definition** describes recurring work: its name, procedure, schedule, time window, priority and the people or groups assigned to it.
- From each definition, Taskmaster generates **occurrences**: one per scheduled date. They are what you validate on the task board.
- An occurrence has one of four statuses:

| Status | Meaning |
| --- | --- |
| Running | To do, within its time window |
| Validated | Done |
| Failed | Done, with a problem reported |
| Missing | Not done before the end of its window. Taskmaster sets this status by itself. |

## Task board

The **Task Board** (`/tasks`) is the home page.

- **Header tiles**: overall progress, then the number of tasks in progress, urgent and completed. A task is *urgent* when its window ends within the hour.
- **Filters**: period (Today, 7d, 30d, 90d or a date range), text search, user and group. **Saved views** stores a set of filters under a name.
- **Compact layout** shows more rows on screen.
- **Completed** shows the occurrences already validated, failed or missing.

Each row shows:
- the periodicity, status and priority;
- the task name and description;
- the assignees and the time window;
- three actions: open the procedure, **validate** (✓) and **report a failure** (✕).

### Validate a task

Click the green check (✓) on the row. Without a checklist, the occurrence becomes **Validated** immediately. With a checklist, a dialog asks for the steps first. The action is recorded in the audit log and counted in the analytics.

### Report a failure

Click the red cross (✕), describe the problem (required) and confirm. The occurrence becomes **Failed**. Managers and administrators see the reason in the reports and the audit log.

### Change a finished status

A super admin can correct an occurrence that is already validated, failed or missing. Hover over its row and click **Edit**, pick the new status and add a comment. Nobody else can change a finished status.

### TV mode

**TV mode** shows the board full screen for a wall display. It refreshes by itself.

For a screen that stays signed in without a personal account, an administrator creates a guest link in **Settings → Security → Guest TV Links**. A guest is read-only and sees only its site.

## Checklists and evidence

A task definition can hold an **execution checklist** of up to 50 steps:
- step types: checkbox, text, measurement or photo;
- each step is required or optional;
- steps can be moved up and down, and indented as **sub-steps** of the step above (one level);
- a checkbox step with sub-steps shows them **always**, or only **if non-compliant**: it is then answered *Compliant* or *Non-compliant*, and its sub-steps appear only for the latter;
- with an empty checklist, validation stays a single click.

When you validate, the steps follow the order of the task and every required step shown must be completed. A non-compliant step does not block validation once its required sub-steps are done; the report keeps it marked as non-compliant. A measurement of zero is a valid answer. A photo step accepts up to 10 pictures, PNG, JPEG or WebP, up to 5 MB each: wait until they are saved before validating. Photos are never public. In the report, a thumbnail opens the photo in a new tab. Viewing one requires access to the task and its site.

The **Execution report** of a finished occurrence shows the answers and the step labels as they were at execution time, even if the checklist changed since. If the server refuses a validation, the answers already typed stay in the dialog.

## Corrective actions

When you report a failure, the checklist can stay incomplete, and every sub-step is shown so that you can flag **Problem here** on the one at fault; the flagged steps name the corrective action. Tick **Create a corrective action** to describe the work needed and, optionally, a due date:
- the action is assigned to you, but a manager can pick another active member of the same site;
- the failed check and the action are saved together;
- a retry does not create a second action for the same occurrence.

### Validating the closing

Switch **Have the closing validated** on in the failure dialog and pick a manager or a team of the site. To impose it on every action of a task, switch **Corrective action validation** on in the task's **Notifications** step or tab; the person reporting the failure then has nothing to choose.

- The assignee describes the resolution and **submits** it: the action moves to **To validate**.
- The validator **approves** it (it closes) or **sends it back** with a reason, and may change what to do, the due date or the assignee. It returns to **Open**.
- Nobody approves their own submission. A team needs a member other than the person doing the action. A manager can change the validator, for instance when that person has left.
- The audit file lists every submission, approval, refusal and reopening.
- The occurrence stays failed throughout, and an escalation treats the action as unresolved until it closes.

The **Corrective actions** page lists open, to validate and closed actions.
- **Who sees what**: you see the actions you own or created; managers see those of their sites.
- **Closing**: the owner or a manager closes an action by describing the resolution, and can reopen it. Closing keeps the original check as failed.
- **Search and filters**: search covers the action title, the task name and the owner. **My actions** keeps the actions you own. **Overdue only** keeps open actions whose due date is before today. Actions due today or without a due date are not overdue.
- **Sorting and pages**: results are sorted by due date, actions without one last, 50 per page.

## Task templates

A manager or super admin saves a task as a template from its row menu in **Task definitions**, then deploys it from **Task definitions → Templates** to one or several sites: one task per site is created, or none if one of them fails.

- A template keeps the definition, recurrence, scheduling window, checklist and procedure (an uploaded file is copied). It keeps no date, assignee, notification or escalation: set them on the deployed tasks.
- The start date is chosen at deployment. Each task takes the time zone of its site, or yours if the site has none.
- The library is shared by all sites. Managers deploy to their own sites only. A template is edited or deleted by its author or a super admin; deployed tasks stay.
- Its author or a super admin edits it from the template list: name, description, priority, checklist, recurrence and scheduling window. The procedure is kept as saved, and tasks already deployed do not change.

## Alert escalation

On a task, in the **Notifications** step or tab, switch **Escalation** on to alert someone else when nobody handles a problem. Set the delay after the deadline (1 to 720 hours) and who to alert: people, groups, e-mail addresses (these need e-mail to be configured) or team channels such as Slack or Teams.

- A **missed** occurrence is escalated if it is still missed after the delay.
- A **failed** occurrence is escalated if it has no closed corrective action after the delay.
- Each occurrence is escalated once. Deadlines that passed before you switched escalation on are not concerned, and neither is anything more than 48 hours past the escalation time (for example after a long outage).

## Delegations

A delegation hands a task to other users or groups for a period, for example during leave. They then see it on their board and can validate it.

1. Open **Task Definitions**, then the task.
2. Open **Delegations** and click **New Delegation**.
3. Set the start and end, the users and/or groups, and optionally a reason (for example *Annual leave*).
4. Click **Create Delegation**.

The same panel lists active and planned delegations. Removing one gives the task back to its usual assignees.

## Create a task

**Task Definitions → Add Task** opens a five-step wizard. Super admins and managers can create and edit tasks:

| Step | What you set |
| --- | --- |
| 1. Definition | Name, priority, procedure (link or file), description, periodicity (daily, weekly, monthly, yearly or custom) and an optional checklist |
| 2. Scheduling | Start date, skip weekends, holidays and closures, interval, time zone, grace period (extra minutes after the end of the window), recurrence mode (on schedule, or from the last completion) and the time window |
| 3. Assignment | Users and/or groups |
| 4. Notifications | Channels, and when to alert: on failure, when missed, or as a reminder before the due time |
| 5. Review & Create | Summary and the next five occurrences |

Examples of schedules are in [Use cases](use-cases.md).

## Closures

**Settings → Closures** lists the days off that are neither weekends nor public holidays: a Christmas shutdown, works, an inventory day.

| Who is closed | Who can add it | Which tasks |
| --- | --- | --- |
| All sites | Administrator | Every task |
| One site | Administrator | The tasks of that site |
| One team | Administrator, or a manager of the site of the team | The tasks given only to that team. With another team at work, or a person assigned by name, the task stays due |

During a closure:

- a **daily** task is skipped;
- a **weekly, monthly or yearly** task moves to the first working day after the closure. If the task is already due that day, only one occurrence is kept;
- a task already under way must be done before the closure. If the closure is announced after that deadline, the deadline moves to the reopening;
- a task whose **Skip closures** option is off stays due.

A closure starts today at the earliest. Once a day has gone by, it stays closed: only the name and the last day can change, and removing the closure ends it. Occurrences moved by hand onto a closed day are kept.

## Todo

**Todo** is a lightweight checklist, separate from the recurring tasks:
- a **Private** list, and a **Collective** list shared with a group or the whole site;
- due dates, priorities (low, normal, high, urgent), subtasks and recurrence;
- reminders by email or push notification, set under **Reminders**;
- **History** lists everything ticked in the private or collective list;
- the **time** of a todo is its **due time**, not a start time. Without a time, reminders use 09:00 (application time zone).
- if you work on **several sites**, the page gathers the todos of all of them, whatever the site picked in the header. Each todo shows its site, and you can filter by site and choose the site of a todo when adding or editing it. Moving a todo to another site removes its team and the person in charge;
- a manager can turn a private todo into a collective one when editing it. It cannot become private again;
- a member of a team can also create collective todos, but only for one of their teams or for a person of it; they manage the ones they created. A todo for the whole site is created by managers only;
- a collective todo given to a team is visible to that team and to the person who created it;
- deleting a todo asks for confirmation first;
- **Trash** keeps deleted todos for 30 days, with their subtasks, comments and files. **Restore** puts one back in its list;
- on a phone, the **…** menu of a todo edits, moves or deletes it;
- a todo with **subtasks** can only be completed once they all are. Ticking it shows what is left, and **Complete all** ticks everything at once. Unticking or adding a subtask reopens the todo.

### Checklist templates

**Templates** saves a list of subtasks you use often, for example the arrival of a new colleague. **Use** fills in a new todo, which you can adjust before adding it. A template is private or shared with a site; shared templates are managed by the managers of the site, who get a **collective** todo from them, ready to assign.

### Comments and discussions

The speech-bubble button of a todo opens its discussion:
- each comment is a card, and **Reply** adds an answer under it. Answers are grouped in time order, one level only (an answer to an answer stays in the same thread). There is no "resolved" state;
- type **@** to mention a person or a team of the todo. The list only offers people who can already see the todo; a mention never gives access to anything more;
- a new comment or answer notifies the person the todo is assigned to and the people or teams mentioned (once each). The author is never notified, and a team is only notified when it is mentioned. The bell is always on; email and push follow the todo channels set by the administrator and your own preferences under **Reminders**;
- the comment button is **coloured, with the number of new comments**, as long as you have not displayed the comments of someone else. This follows you across devices and does not depend on the bell;
- a notification opens the right todo and the right comment, even if the todo was ticked long ago. If the todo is no longer available to you, a message says so.

### My todos (floating button)

The round button at the bottom right lists **your** todos: your private todos and the ones assigned to you in person. Todos that are only visible to your site or your teams, or assigned to someone else, are not in it, and the red badge counts the same todos. Use the arrow on a todo to open it in the full page.

Quick add reads the date, time and priority from what you type:

```text
Call the supplier @tomorrow @14:30 !urgent
```

| Token | Examples |
| --- | --- |
| Priority | `!low` `!normal` `!high` `!urgent` |
| Day | `@today` `@tomorrow` `@monday` `@+3d` `@+2w` `@2026-11-02` `@02/11` |
| Time | `@14:30` `@9h` |

Anything else stays in the title. The French words (`@demain`, `!haute`…) work too. An administrator can turn the module off in Settings → General.

## Kanban

Kanban boards follow work from idea to done, in free columns. Open **Kanban** in the sidebar.

- **New board** makes one for yourself (**Only me**), for one of your teams (**A team**) or, for managers, for the whole site. Everyone can make a personal board; a member of a team makes boards for their own teams only. A board starts with *To do*, *In progress* and *Done*.
- **Cards** hold a title, notes, a priority, a due date and one person in charge, chosen among the people of the board. Add one with **Add a card** at the bottom of a column: Enter adds it and keeps the field open for the next.
- **Move a card** by dragging it, with the mouse, a finger (press a moment, then drag; a swipe still scrolls) or the keyboard (focus the card, Space to lift it, the arrows to move it, Space to drop it). The menu of a card also offers **Move to…**, which is the easy way on a phone.
- **Columns** can be added, renamed, reordered with their handle and deleted. A column marked as done (the double tick) finishes the cards dropped in it. Deleting a column that holds cards asks where they go; a board always keeps one column.
- **Archive:** a card left a week in a done column is archived; **Archive** lists them and **Put back** returns one to its column.
- **Trash:** a deleted card or board stays 30 days in the trash, and can be restored there; deleting a card also offers **Undo**.
- **Who changes what:** whoever sees a board adds, edits and moves its cards. Its creator, and the managers of its site, also rename it, shape its columns and delete it. A team board is seen by the members of the team and the managers of the site; a site board by everyone on the site.

The board refreshes by itself every few seconds, so a colleague's move shows up. An administrator can turn the module off in Settings → General.

## Analytics

**Analytics** (`/analytics`):
- **Overview**: compliance rate against the goal, success, failure and missing counts, a status trend by day or week, and the tasks below the goal under **Needs attention**;
- **By task**: ranking of the tasks over the selected period;
- **By user** (managers and super admins): ranking of the users;
- **Reports** (managers and super admins): export to CSV or PDF, and the **audit file**: one PDF for a site and a period of up to a year, with the recorded occurrences, checklists, photos, corrective actions, skipped or moved occurrences and, for super admins only, the audit log of the site's tasks. It is written in the language of the app (French or English), includes deleted tasks and those excluded from analytics, and shows the photos, WebP included. Each download is recorded in the audit log;
- **TV mode**: a full-screen layout for a 1080p wall screen, refreshed every 30 seconds.

To keep a task out of the figures (a test task, a housekeeping routine), tick **Exclude from analytics** when you create or edit it. Its past and future activity then no longer counts in the overview, trends, rankings, compliance, exports or reports, and ticking the box off brings it back. The task still runs, appears on the task board, and notifies as usual.

## Profile

Open the account menu, then **Profile**, to:
- change your display name and password;
- set up MFA and passkeys.

Todo reminder preferences are under **Todo → Reminders**.

Your role and email address are managed by an administrator. The MFA recovery codes are shown only once, when you enable MFA: keep them before closing the dialog. If you lose your phone, use one of them on the sign-in page (**Use a backup code**). If you have lost the codes too, ask a super administrator to reset your MFA.

## Who sees what

| Page | Super Admin | Manager | User | Guest |
| --- | --- | --- | --- | --- |
| Task Board, Todo, Corrective actions | ✓ | ✓ | ✓ | Board only |
| Analytics | ✓ | ✓ | Without By user and exports | Through an analytics guest link |
| Task Definitions | ✓ | ✓ | Read only | |
| Task templates | ✓ | Deploys to their sites | | |
| Audit file export | ✓ | Their sites, without the audit log | | |
| Settings | ✓ | Users only | | |
| Audit Log | ✓ | | | |

Opening a page your role does not allow shows an "access denied" message. The server enforces the same rules.
