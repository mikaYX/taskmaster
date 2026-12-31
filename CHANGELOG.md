# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [1.2.4] - 2026-12-31

First stable release of the 1.2.4 line: it gathers everything from 1.2.4-beta.1 to 1.2.4-beta.3 below. There is no new database migration compared with 1.2.4-beta.3.

### Security

- **Dependencies:** `npm audit` now reports no vulnerability. `glob`, `minimatch` and `js-yaml` are moved to their fixed versions through `overrides`. They only concern the build and test tools and the backup archive code, and no application behaviour changes.

## [1.2.4-beta.3] - 2026-12-23

**Database migration:** the migrations are folded into one file, `20261223193001_baseline`. Compared with 1.2.4-beta.2 it adds `tasks.planned_since` and `api_keys.site_ids` and removes four indexes that repeated other ones. Run `prisma migrate deploy` **before** starting the new version: the Docker image, the Windows installer and `update.bat` already do. Existing data is kept.

### Added

- **Reset MFA:** a super administrator can remove the MFA of an account whose owner lost both the phone and the recovery codes (Users → ⋯ → Reset MFA).
- **API keys per site:** a new key is created for chosen sites and is refused on the others ([API keys](docs/api-keys.md)). Scripts that create keys through the API must now send `siteIds`. Existing keys keep their access.

### Changed

- **Google, Azure AD and OIDC sign-ins** use PKCE and can only be finished by the browser that started them. The sign-in must start at the address set in `BACKEND_URL`.
- **SAML:** an assertion is accepted once. A provider that sends no expiry date on its assertions is refused.
- **SSO accounts** (Azure AD, Google, OIDC, SAML) are recognised by the identifier the provider gives the person, no longer by their user name. Existing accounts are tied at their next sign-in when the e-mail address matches. SAML requests no longer ask for an e-mail NameID: the provider chooses its format ([how it works](docs/authentication.md#how-an-sso-account-is-recognised)).
- **Required MFA:** where MFA is required (Settings → Authentication), local and LDAP accounts without it now set it up at their next visit, before anything else. The setting was displayed but not applied. SSO accounts keep the rules of their identity provider.
- **Turning MFA off** asks for the account password, a 6-digit code or a recovery code.
- **Password changed or reset:** the account is signed out on its other devices.
- **Setup wizard:** it asks for the installation secret, the value of `BOOTSTRAP_SECRET` in the `.env` file of the server. Installed servers are not concerned.
- **Behind a reverse proxy:** sign-in limits now use the client address only when `TRUST_PROXY` covers the proxy. Set `TRUST_PROXY=1` behind a single one; otherwise everyone shares the same limit. The server says so in its log.
- **Accounts without a site** see no task instead of the tasks of every site, and a message invites them to ask for one.
- **Delegations:** a new delegation, or new dates, cannot cover a period already planned for the same task. Delegations that already overlap keep working.
- **Task form:** the "continuous block" option for consecutive weekdays is gone. It kept only the first of the selected days, so the task was due that day alone. Tasks created with it keep their recurrence: check them if you used it.
- **`GET /status`** reads at most 366 days per request and says so when asked for more.
- **Deleting and restoring a task** is offered to super administrators only: the server already refused it to the others.
- **Old delivery receipts** (which keep an alert from being sent twice) are removed after 400 days by a new nightly job.
- **People of other sites:** only people and teams of the site of a task can be assigned or delegated to it, and a team only takes people of its site. Super administrators can be given any task. What was assigned before stays.
- **Managers** see in the lists of people those of their sites and the super administrators, no longer everyone.
- **Managers and shared accounts:** a manager changes the name, email or role of an account, resets its password, deletes or restores it only when they manage all its sites. Its sites and teams can still be arranged by any of its managers.
- **`POST /status` and `DELETE /status`** follow the rules of the board: assigned people only, and a completed status is changed by an administrator.
- **Grace period:** it is counted from the end of the time window, as the help of the form says: with a window ending at 18:00 and 120 minutes, the task is late from 20:00. It was counted from midnight UTC, on the first day. A weekly or monthly task can be done until the end of its week or month, so its grace period now starts there: a monthly task with two days of grace is late two days after the end of the month, no longer on the 3rd. **Check the tasks that have a grace period**, above all those where you relied on the earlier warning.
- **Recurrence from the last completion:** the occurrence is due within the time window of its day, and skips weekends and holidays when the task does. It was missed as soon as it appeared.
- **Plain users** no longer see the buttons that create, edit, run, assign, deactivate or delete a task: the server refused them.
- **After signing in,** you come back to the page you had asked for, for example the task of an e-mail link.
- Reading the board, the lists or the notifications allows 600 requests per minute and per address instead of 60, so that colleagues sharing one connection no longer block each other. Writing and signing in keep their limits.
- A recurrence by the hour or shorter (`FREQ=HOURLY`) is refused: occurrences are followed per day. So is a rule that gives no date, such as the 30th of February, or whose interval is not a whole number from 1 up.
- **Docker Compose:** PostgreSQL and Redis can be reached only from the server itself. To open them to other machines, set `DATA_BIND_ADDRESS` in `.env` (see docs/configuration.md).

### Fixed

- **Interface details:** the screen shown when a page fails names it in the language of the screen; a procedure that cannot be downloaded says so; the backup file to import can be chosen with the keyboard; on tablets the Edit button of a finished status shows without hovering; the review step of a new task names the recurrence mode.
- **Correcting a finished status:** the Edit button of a validated, failed or missed occurrence did not appear on the task board; super administrators have it again, and the dialog starts from the status of the occurrence.
- **Checklist answers** already recorded are kept when a status is corrected without new ones.
- **The same request sent twice at the same moment** with an idempotency key is carried out once.
- **Readability:** the badges of the task board are darker in the light theme, and red text has its own shade in both themes. Buttons keep their colours.
- **Outgoing requests** (webhooks, SSO, update check) check the address of every redirect, and refuse more reserved ranges, among them `100.64.0.0/10`. Branding images over the size limit are refused while they upload, and a refused sign-in takes as long whatever the name.
- **`AUTH_LOCKOUT_IP_WHITELIST`** also exempts its addresses from the lockout after repeated failures, as documented. Only the per-minute limits skipped them.
- **Compliance PDF:** its footer gives the time in the time zone of the site (else the server's), and names it, instead of the server clock.
- **Todos:** saving a collective todo or a comment no longer waits for the e-mails and team messages to leave.
- **Kanban:** cards moved at the same moment on a board no longer fail for one of the two people, and a move only writes the cards that change place.
- **Uploading a procedure** again no longer overwrites the file in use before the task has changed.
- **Deleting a task for good** also removes its proof photos from the disk. They stayed there. Photos already left behind are not touched.
- **Editing a task:** the people and teams changed in its Assignment tab are saved. The tab accepted the changes and dropped them.
- **Recovery codes:** they are accepted at sign-in. The page cut them at six characters and the server rejected them.
- **Recovery codes on screen:** the dialog that shows them once no longer closes with Escape or a click outside.
- **Sign-in page:** fully translated, and a failed SSO sign-in now says so.
- **LDAP:** a search filter can use `{{username}}` several times, and names with special characters are found.
- **Restoring a full backup with Docker:** it deleted the uploaded images, then stopped before the database. The database is now replaced first, whole or not at all, and the files after it.
- **Restoring a backup made before an update:** it failed and left the database without some of its links. The database is now fully replaced, then brought to the current version.
- **Full backups** contain the attachments of todos, and the real version of the application. An archive made by a newer version is refused.
- **Scheduled backup that fails:** it was shown as a success. It is recorded in the audit log and super admins are notified.
- **Large databases:** a backup or restore step can take one hour instead of five minutes, and Docker waits up to two minutes for a running backup when it stops the application.
- **Interrupted backups:** their unencrypted working files are deleted at the next start or backup, once they are six hours old.
- **Docker without Internet access:** the image contains the migration engine. It was downloaded at the first start of each container.
- **Sites:** tasks, statuses, schedules and delegations of another site are out of reach whatever the route, and members are added only from the sites of the manager.
- **Webhook called with an API key:** completing or deleting a task works. It failed because a key is not a user.
- **Counters of the day** (`GET /dashboard/stats`) cover the sites of the caller only.
- **Analytics** opened without any site no longer fails.
- **Task put back in service, restored or rescheduled:** the days before are no longer marked as missed. Neither are those before the creation of a task that starts in the past. This adds a nullable column to the database.
- **Yearly tasks over several months** stay on the board until their deadline and are marked as missed after it. A period from November to January ends in January.
- **American time zones:** the task of the day is on the board from the opening of its window instead of the evening, reminders are sent before the deadline, and today is accepted as a start date.
- **Skipped or moved occurrence:** a weekly or monthly one no longer comes back on the days after, and a moved one with a checklist can be validated on its new day.
- **Two delegations of a task at the same time** are both recognised.
- **Task details:** the grace period was shown in hours, it is in minutes.
- **Editing a task** no longer changes its recurrence mode, nor removes its notifications, when they could not be read. What is being typed stays when the data is read again.
- **Task wizard:** a second click while the notifications or the file are being sent no longer creates the task twice.
- **Pages left open past midnight:** the board, the TV screens and the analytics move to the new day. Dates picked by hand stay.
- **Server that does not answer:** lists and settings pages say so and offer to try again. They looked empty, and a settings page could be saved with default values. A page opened during a restart goes on by itself.
- **Remembered site:** it is forgotten when the account can no longer open it, and when signing out. Every request was refused until the browser data was cleared.
- **Execution report being typed:** it stays open when the board is refreshed.
- **Copy buttons** work when the application is opened over plain HTTP, and say so when nothing was copied.
- **Error page:** opening another page is enough to leave it.
- **On a phone,** the menu closes once a page is chosen. The todo button is no longer shown on TV screens.
- **Screen readers:** the page announces its real language, and buttons with only an icon have a name.
- A backup, an export or a reminder missed while the server was stopped or busy is made as soon as it is back, once. A reminder is still sent as long as the deadline is ahead.
- One notification channel that fails no longer stops the hourly alerts of the other tasks.
- When Redis is down, a request answers in a few seconds instead of more than a minute, and work already done is no longer reported as failed.
- A slow mail server no longer makes the same alert leave several times, and a service asking to wait no longer holds up the audit.
- When the LDAP directory does not answer, the sign-in page says so and the attempts no longer lock anybody out. Signing in with a short LDAP name works again after the first time.
- **Docker Compose:** the application answers when `PORT` is changed in `.env`, and the logs of the containers no longer fill the disk.
- **Interface:** the messages at the top right follow the theme chosen in Taskmaster, not the theme of the computer.
- **Administration tools:** `backend/scripts/admin/reset_password.js` and `clear.ts` work again.
- **Server logs:** without an OpenTelemetry collector (`OTEL_EXPORTER_OTLP_ENDPOINT`), the server no longer prints every trace on the console. The logs keep only what the application says, and the server starts faster.
- **Editing a task:** its recurrence is sent only when it was changed. A rule that the form cannot show in full, such as "every day, Monday to Friday" created through the API, is no longer simplified by an unrelated edit, a new start date included.
- **Custom recurrence:** a monthly task switched to a custom rule kept its day of the month without showing it, and most of its dates disappeared. A task already saved that way keeps its rule until its recurrence is changed.
- **Recurrence that gives no date:** it no longer slows down the whole application while a date is looked for.
- **Restore that cannot put every file back:** the data was replaced, but the page only said that it had failed and nothing was written in the audit log. Both now say which part is missing.
- **Task form:** a missing date says that the field is required, in the language of the user, instead of a technical message in English.

### Performance

- The board, the audit and the reminders work out the occurrences several times faster, and an old task no longer costs more than a new one. The audit no longer holds up the other requests while it runs.
- Pages and data are compressed, and the browser keeps the files of the interface until the next version.

### Security

- Temporary passwords, MFA and passkeys that must be set up first are now checked on every API route.
- Secret values are masked before they are written to the audit log. Those already recorded are masked once, in the background after the first start, and again when an older backup is restored; the entries, their dates and authors are kept. Audit files exported earlier are not changed.
- More actions are recorded in the audit log: MFA, passkeys, API keys, site members, backups and restores.
- Session handling hardened. Updating is recommended for every installation that uses MFA.
- Uploaded images are named after their real content and served with headers that prevent the browser from running them.
- The server warns at startup when a secret still has the value of the example file. See `docs/configuration.md` before you change one.
- Accounts of TV screens are returned without their password hash, a team is readable only from its own site, and CSV reports write a name that looks like a formula as text.
- The database container used when the server has no PostgreSQL client must be the one the application connects to.

## [1.2.4-beta.2] - 2026-12-22

**Database migration:** adds the `closures` table and `tasks.skip_closures`. Run `prisma migrate deploy` **before** starting the new version.

**What changes on existing tasks:** some tasks were wrongly left out on ordinary days (see "Fixed"). They come back from the day of the update; the days before it are left as they were, and nothing is marked as missed after the fact.

### Added

- **Exceptional closures (Settings → Closures):** close all sites, one site or one team for a day or a period. Daily tasks are skipped; weekly, monthly and yearly ones move to the first working day after the closure. When the next occurrence of the same task is due that day, only one is kept. An administrator closes sites and teams, a manager the teams of their sites. A task given to several teams is only skipped when all of them are closed and nobody is assigned by name.
- **Skip closures, per task:** on by default for every task, existing ones included. Turn it off for a task that is due even during a closure.
- **Holiday countries:** Romania, Tunisia, Switzerland and Turkey can be chosen, for the whole application or for one site.

### Changed

- **Task preview:** without explicit options, it skips weekends and holidays like the creation does.

### Fixed

- **Weekends:** the day of the week was read in the time zone of the server. On a server in UTC, a daily task in Paris was skipped on Mondays and due on Saturdays in summer.
- **Holidays:** only public holidays are skipped. Halloween, Tax Day in the United States or the carnival days in Germany no longer hide tasks.
- **Lost occurrences:** a monthly task of the 31st disappeared when that day was a Sunday or a holiday. It now moves to the next working day.
- **Deadlines:** on a server in UTC, a monthly task could end one day late (1 April instead of 31 March).
- **Validation:** a task with a checklist can be validated on the day it was moved to. It was refused with "No scheduled occurrence exists for this date".
- **Same day twice:** a task scheduled on Saturday, Sunday and Monday no longer appears several times on the Monday.
- **Moved occurrences:** an occurrence brought forward from a later period was due at midnight, so missed at once. It keeps its time window.
- **Missed tasks:** they are stored under the day of the task, no longer sometimes the day before, and match the task board.
- **Skipped and moved occurrences in the Americas:** the change applies to the chosen day, no longer to the one before.

### Security

- `mysql2` 3.27.0, pulled in by the Prisma command line (GHSA-f763-mv98-7rv9). Taskmaster does not use MySQL.

## [1.2.4-beta.1] - 2026-12-16

**Database migration:** adds the Kanban boards (`kanban_boards`, `kanban_columns`, `kanban_cards`), the todo trash (`todos.deleted_at`), the edit date of todo comments and the `todo_templates` table. Run `prisma migrate deploy` **before** starting the new version: the Docker image, the Windows installer and `update.bat` already do. Existing data is kept.

### Added

- **Users and groups:** the users list shows the sites and groups of each person, with a search and filters by site and by role; the groups list shows who is in each group, with the same search and site filter.
- **Several sites per user:** choose the sites and the groups of a user when creating **and** editing the account. Leaving a site also removes the person from its groups. A manager only changes the sites and groups they manage; the others are kept. These changes are recorded in the audit log.
- **Members at group creation:** pick the members of a group while creating it.
- **Todo, several sites:** the page gathers the todos of all your sites and shows the site on each one, with a filter by site and the choice of the site when adding or editing a todo.
- **Todo, from private to collective:** a manager can share a private todo with a site when editing it, then assign it to a team or a person.
- **Kanban boards (new module):** boards with free columns (add, rename, reorder, delete) and cards that move by mouse, finger or keyboard, built on dnd-kit. A board is private, shared with a team or with a whole site (managers). A card has a title, notes, a priority, a due date and a person in charge. Cards finished for a week are archived, and what is deleted stays 30 days in the trash. The module is turned on or off in Settings → General and in the setup wizard, **and is on by default, like the Todo**: it shows up in the sidebar of existing installations after the update.
- **Todo, collective for your team:** a member who belongs to a team can create collective todos for that team, or for one person of it, and edit, delete and restore the ones they created. A todo for the whole site stays reserved to managers.
- **Todo deletion asks first:** deleting a todo, from the page or the floating button, opens a confirmation that says how many subtasks go with it, to avoid an accident.
- **Todo trash:** a deleted todo stays 30 days in the trash, with its subtasks, comments and files, and can be restored.
- **Todo checklist templates:** save a list of subtasks, for yourself or for a whole site, and start a new todo from it.
- **Todo comments** can be edited by their author and are then marked as edited. Only the people newly mentioned are notified.
- **Todo on phones:** the menu of each todo moves it up, down, first or last.

### Changed

- **Dashboard:** a task that closes within the hour shows the minutes left, in a badge with a pulsing dot that turns red for the last 15 minutes.
- **Users and groups:** new design for the two lists, the user and group windows and the members panel. Both lists now cover every site you manage, whatever the site picked in the header.
- **Todo access:** a collective todo given to a team is only visible to that team and to the person who created it. Managers no longer see or change the todos of teams they do not belong to.
- **Todo, new look:** lighter rows, the circle to tick carries the priority, one segment per subtask shows the progress, and the subtasks are part of the card. Web addresses in titles and notes can be opened. On phones the actions are in one menu.
- **Todo with subtasks:** it can only be completed once its subtasks are. Ticking it lists what is left and offers to complete everything. Unticking or adding a subtask reopens it.
- **Todo search** also looks in the notes, and ignores accents in the list.
- **Todo:** "Delete all" becomes "Move all to trash". It only takes the completed todos on screen (last 24 hours, with the current filters) instead of erasing every completed todo of the tab, and they can be restored.

### Fixed

- **Dashboard:** missed tasks no longer count as completed. They have their own counter and list, and lower the progress. The progress ring shows the done part in green and the missed part in orange, so it is full once nothing is left to do.
- **Avatars** show the initials of the first and last name instead of the first two letters of the first name.
- The number of members of a group is refreshed right after adding or removing someone.
- **Backup restore on Linux:** a restore now uses the database container (`BACKUP_DOCKER_CONTAINER`) when the PostgreSQL client of the server is older than the backup, as a backup already did. It failed with `unsupported version in file header`. The Docker image and Windows installations were not affected.
- **Analytics:** the side panel of a figure scrolls when the list of tasks is long.
- **Todo:** "today" and "overdue" follow the application time zone instead of UTC.
- **Todo:** the reminder of a subtask goes to the person the parent todo is assigned to, not to the whole team.
- **Todo:** quick add keeps a time typed without a date (it means today), and a failed action now shows an error.
- **Todo:** the API no longer answers when the module is turned off.

## [1.2.3] - 2026-12-16

First stable release of 1.2.3, including the changes tested in 1.2.3-beta.1 through beta.8 (see their sections below for the detail). The notes below cover the upgrade from 1.2.2. This stable release publishes the Docker tags `1.2.3` and `latest`.

**Database migration:** the migrations are folded into one file, `20261204120001_baseline`. Compared with 1.2.2 it adds threaded todo comments, mentions, the per-person "comments read" mark (existing comments count as read), `tasks.exclude_from_analytics` (off by default), the tables `task_escalations` and `task_templates`, the validation columns of `corrective_actions`, the `task_action_validations` table and the `PENDING` state. Run `prisma migrate deploy` **before** starting the new version: the Docker image, the Windows installer and `update.bat` already do. Existing data is kept.

**Windows:** the cache is now shipped with Taskmaster ([Microsoft Garnet](https://github.com/microsoft/garnet), service `TaskmasterCache`): Memurai is no longer needed. Updating a server that used a local Memurai disables it (without uninstalling it) and switches to the shipped cache; users sign in again once. To keep your own Redis, update with `REDIS_MODE=Existing`. Back up the database before updating. Linux and Docker installations keep Redis and need no change.

**New dependency:** `sharp`, a native image library, prepares the photos of the audit file.

### Added

- **Task templates, audit file export and alert escalation** (a PDF audit file per site and period, templates deployed to several sites, an alert when a missed or failed occurrence stays unresolved).
- **Corrective action validation**, problem pointing in the failure dialog, several photos per step, checklist sub-steps and step ordering.
- **Todo discussions** (answers, @mentions, unread comment button, notification links) and the option to exclude a task from analytics.

### Changed

- **Windows installer:** ships its own cache (Garnet) and works without internet access; backup, restore and import jobs no longer use BullMQ and run one at a time; only `.enc` backup files are accepted for import.
- Redesigned validation dialog, checklist editor and task report; thinner scrollbars; "My todos" lists only your todos.

### Fixed

- **Windows installer:** an update or a new attempt no longer fails with error 1722 when a Taskmaster process was left running, a failed extraction is written to `install.log` with the file in use, and no console window flashes during setup.
- Restoring a backup from the screen, missed-task alerts, task and checklist editing, backup "Next run" and several smaller issues listed in the beta sections.

### Security

- `npm audit` reports no vulnerability: the dev dependency `babel-plugin-istanbul` moves to 8.x, which drops the vulnerable `glob` 7 (GHSA-c6wh-w8c3-cv3g).
- The release pipeline scans the Docker image and does not push it if it has a fixable HIGH or CRITICAL vulnerability.

## [1.2.3-beta.8] - 2026-12-11

Beta of 1.2.3, for testing only (pre-release, `beta` Docker tag, never `latest`). No database migration since 1.2.3-beta.5. It only changes the Windows installer and the documentation.

### Fixed

- Windows installer: an update or a new attempt no longer fails with error 1722 when a Taskmaster process was left running. The services are stopped, any process still running from the installation folder is killed before files are replaced or removed, and a failure to extract is written to `install.log` with the file in use.
- Windows installer: no more console windows flashing during setup. Updating from 1.2.3-beta.7 or earlier can still show a few, from the removal of the previous version.

### Documentation

- The README and the guides say that the Windows package includes its cache (no Redis or Memurai to install), and the troubleshooting guide covers a failing Windows installation.

## [1.2.3-beta.7] - 2026-12-11

Beta of 1.2.3, for testing only (pre-release, `beta` Docker tag, never `latest`). No database migration since 1.2.3-beta.5.

**Windows:** try this version on a test server first, especially an update from an installation that uses Memurai: back up the database before updating.

### Changed

- **Windows installer:** the cache is now shipped with Taskmaster ([Microsoft Garnet](https://github.com/microsoft/garnet), service `TaskmasterCache`): Memurai is no longer needed, and the installation stays possible without internet access.
  - Updating a server that used a local Memurai disables it (without uninstalling it) and switches to the shipped cache. Users sign in again once. To keep your own server, update with `REDIS_MODE=Existing`. See [Windows installation → Cache](https://github.com/mikaYX/taskmaster/blob/v1.2.3-beta.7/docs/windows-server-2019-local.md#cache).
- Backup, restore and import jobs no longer use BullMQ. They run one at a time. Backups and imports keep three attempts; a restore is tried once, because it is destructive. A job that has not started when Taskmaster stops is reported as failed instead of running after the restart: start it again. Linux and Docker installations keep Redis and need no change.
- **Backup import:** only `.enc` backup files are accepted. Other files were stored but never appeared in the history.

### Fixed

- **Restore from the screen:** restoring a stored backup or an analysed external file failed with “No file uploaded”.
- **Restore and import:** the screen announced success as soon as the job was queued. It now waits for the end of the job and shows why it failed.
- **Shutdown:** on `SIGTERM` (Docker, Linux services) the server no longer exits in the middle of its shutdown: the running backup job finishes first, and stopping it while Redis is down no longer waits for Redis.
- **Windows installer:** an update no longer fails now and then with `WinSW 'install' failed with exit code 1073`: the service is unregistered only once it has stopped.
- **Windows installer:** a failed update no longer removes the existing Taskmaster service.

### Security

- **Windows installer:** the database passwords passed on the command line are masked in `install.log`, including the entries of earlier installations. Passwords already written to a log should be changed.
- **Dependencies:** `protobufjs` updated to 7.6.6 (moderate advisories). The production dependencies have no known vulnerability.

## [1.2.3-beta.6] - 2026-12-04

Beta of 1.2.3, for testing only (pre-release, `beta` Docker tag, never `latest`). No database migration since 1.2.3-beta.5.

### Fixed

- **Corrective action validation:** a team without an active member, or whose only member is the person doing the action, can no longer be chosen as validator, and empty teams are no longer offered.
- **Corrective action validation:** a validator who submitted the action is now told why there is nothing to approve.
- **Audit file:** each corrective action lists who submitted, approved, refused or reopened it, when and why, and the audit log of the file includes the operations on corrective actions.

## [1.2.3-beta.5] - 2026-12-04

Beta of 1.2.3, for testing only (pre-release, `beta` Docker tag, never `latest`). It includes the changes prepared as 1.2.3-beta.4, which was not published.

**Database migration:** the migrations are folded again into one file, `20261204120001_baseline`. Compared with 1.2.3-beta.3 it adds the validation columns of `corrective_actions`, the `task_action_validations` table and the `PENDING` state. Run `prisma migrate deploy` **before** starting the new version: the Docker image, the Windows installer and `update.bat` already do. Existing data is kept.

### Added

- **Corrective action validation.** When reporting a failure, ask a manager or a team of the site to approve the closing, or impose it on a task (Notifications step or tab). The action then goes Open → To validate → Closed. The validator approves or sends it back with a reason, and may change what to do, the due date or the assignee; nobody approves their own submission. The occurrence stays failed. E-mail and web push tell the validator, and the assignee when refused.
- **Pointing out the problem.** In the failure dialog, flag the steps or sub-steps at fault: they name the corrective action and stand out in the report, notifications and audit file.
- **Several photos per step.** A photo step accepts up to 10 pictures, picked together or one after the other, each removable before validating. The report and the audit file show them all.
- **Checklist sub-steps** (one level). In the task editor, indent a step under the one above it. A checkbox step with sub-steps can show them always, or only when it is answered “Non-compliant”: they then appear in the validation dialog, and the required ones must be filled in. The server applies the same rules; the report, notifications and audit file show the hierarchy.
- **Checklist order.** Steps can be moved up and down in the task editor; a main step moves with its sub-steps.

### Changed

- **Validation dialog:** steps follow the order of the task; optional ones are no longer grouped and folded at the bottom. Each step is a card that turns green once filled in, the whole card ticks a checkbox, photos have a clear drop area with thumbnails of the saved pictures, and a bar shows the required steps left.
- **Checklist editor:** one compact numbered line per step, with long labels shown in full, an icon per step type and a switch for required steps.
- **Task report:** shows how many boxes were checked, one compact line per step with its state, photos as thumbnails that open in a new tab (instead of a download button), and who recorded it, when and with which comment.
- **Continuous integration:** the PostgreSQL checks build their database from the migrations and fail if the Prisma schema differs from them.

### Fixed

- **Task validation:** the comment field no longer asks why the task failed when validating it.
- **Backup settings:** “Next run” showed the current time. It now shows the next date of the saved backup schedule.
- **Database schema:** the Prisma schema now declares, like the database, that the person or team a corrective action is assigned to cannot be deleted (`RESTRICT`). The database does not change.

## [1.2.3-beta.3] - 2026-12-03

Third beta of 1.2.3, for testing only (pre-release, `beta` Docker tag, never `latest`).

**Database migration:** the migrations are folded again into one file, `20261203181601_baseline`. Compared with 1.2.3-beta.2 it adds the tables `task_escalations` and `task_templates`. Run `prisma migrate deploy` **before** starting the new version: the Docker image, the Windows installer and `update.bat` already do. Existing data is kept.

**New dependency:** `sharp`, a native image library, prepares the photos of the audit file.

### Added

- **Task template library.** Managers and super admins save a task as a template and deploy it to several sites at once, from Task definitions → Templates. Its author or a super admin can edit it.
- **Audit file export.** In Analytics → Reports, managers (for their sites) and super admins download one PDF for a site and a period: occurrences, checklists, photos (JPEG, PNG and WebP), corrective actions, skipped or moved occurrences and, for super admins, the audit log. The file follows the language of the app (French or English).
- **Alert escalation.** On a task, choose a delay after the deadline and who to alert (people, groups, e-mail addresses, team channels) when a missed occurrence is still missed, or a failed one has no closed corrective action. One escalation per occurrence; deadlines that passed before activation are not concerned.

### Fixed

- **Missed-task alerts:** a delivery failure on one occurrence no longer stops the audit run for the following ones.
- **Editing a task** with a custom recurrence no longer shows it as daily, weekly or monthly, nor converts it on save.
- **Editing a task** no longer resets its priority and custom time window: the form now receives the saved values.

## [1.2.3-beta.2] - 2026-12-03

Second beta of 1.2.3, for testing only (pre-release, `beta` Docker tag, never `latest`). No database migration since 1.2.3-beta.1.

### Changed

- **Task validation.** Checklist steps are labelled **Required** or **Optional** instead of an asterisk. Optional steps are folded under "Optional steps (N)"; each person's choice to open them is remembered in their browser. The title and buttons stay in place while the steps scroll.
- **Scrollbars** are thinner and follow the light or dark theme across the application.

### Security

- Updated dependencies so that `npm audit` reports no known vulnerability (including `cross-spawn`, `react-router`, `minimatch`, `glob`, `terser` and `i18next`, now 26).
- Removed the outdated `backend/package-lock.json` and `frontend/package-lock.json`; the root lockfile is the only one, and the Docker image no longer ships the old copy.
- The release pipeline now scans the Docker image and does not push it to Docker Hub if it has a fixable HIGH or CRITICAL vulnerability.

## [1.2.3-beta.1] - 2026-11-19

First beta of 1.2.3, for testing only (pre-release, `beta` Docker tag, never `latest`).

**Database migration:** the migrations are folded again into one file, `20261119161947_baseline`. Compared with 1.2.2 it adds threaded todo comments, mentions, the per-person "comments read" mark (existing comments count as read) and `tasks.exclude_from_analytics` (off by default, so no figure changes). Run `prisma migrate deploy` **before** starting the new version: the Docker image, the Windows installer and `update.bat` already do. Existing data is kept.

### Added

- **Todo discussions.** A comment can be answered; answers are grouped under it, like comments in a document. Type **@** to mention a person or a team of the todo (only people who already have access are offered; a mention grants nothing).
- **Comment notifications.** A new comment or answer notifies the assignee and the people or teams mentioned, once each. The author is never notified and a team only when it is mentioned. Bell always; email and push follow the todo channels and your preferences.
- **Unread comment button.** The comment button turns amber with the number of new comments until you have displayed them, on every device.
- **Notification links open the todo.** Comment, assignment and reminder notifications (bell, email, push) open the right todo and comment, even a todo ticked more than 24 hours ago. Older notifications still open the list.
- **Exclude a task from analytics.** A checkbox on the task form leaves the task out of every analytics figure, report and export (past and future); it still runs and notifies.

### Changed

- **"My todos" lists only your todos**: your private todos and those assigned to you in person, and its badge counts the same.
- **The todo time is labelled "Due time"** with a hint: it is not a start time, and without it reminders use 09:00. Reminders are unchanged.

### Security

- **`effect` is pinned to 3.22.5** (npm override), which fixes a ReDoS in `Schema.TemplateLiteral` (GHSA-7589-6fvf-x4pw) reached through the Prisma CLI and `@hookform/resolvers`. `npm audit` now reports no vulnerability.

## [1.2.2] - 2026-11-10

First stable release of 1.2.2, including the changes tested in 1.2.2-beta.1 through beta.10 (see their sections below for the detail) and the fixes made since. The notes below cover the upgrade from 1.2.1. This stable release publishes the Docker tags `1.2.2` and `latest`.

**Database migration:** the migrations are folded into one file, `20261110153427_baseline`. It adds, compared with 1.2.1, `task_notifications.reminder_offset_minutes` (default 60 minutes, so existing reminders do not change), the todo reminder email default, the team assignee of corrective actions and the team leads, and it fills the empty email of local accounts whose username is an email address (accounts that already have an email, deleted accounts and non-local accounts are left alone). Run `prisma migrate deploy` before starting the new version: the Docker image, the Windows installer and `update.bat` already do. Existing data is kept.

### Added

- **Assign to a team, team leads and bulk actions.** Todos and corrective actions can go to a team, a team can have several leads, and managers can delegate, deactivate, reactivate or delete several tasks at once.
- **Todo notification channels** (Settings > Communication > Todo notifications), and a **reminder delay per task channel** (15 minutes to 24 hours).
- **Windows installer in the release.** Every tagged release attaches the `Taskmaster-<version>-x64.msi` and its `SHA256SUMS`.
- **Last run of each job on the Jobs page**, and **profile photos on todos** (assignee and who completed it).

### Changed

- **Failure, missed-task and reminder emails have a new design and carry the checklist.** Titles are clearer (`Tâche non réalisée`, `Échec de tâche : …`). **A helpdesk rule that matches the old subject has to be updated.**
- **"Security" is now "Users and groups"** in Settings, with a description that matches (accounts, roles, teams and access).
- **A more modern period selector** on the task board and the analytics page.
- **One module reads, writes, encrypts and masks every setting**, the first-start wizard and the email settings page save through it, and every scheduled job is locked and reports its result the same way.

### Fixed

- **The first administrator now has an email.** The setup wizard asks for an email address but stored it only as the username, so the profile page showed no email, the users list hid the gap by falling back to the username, and the automatic export skipped the account. The address is now saved as the email too, and the migration repairs existing local accounts.
- **The profile page refreshes after an account is edited** from the users page (email, name, role), instead of keeping the previous values for up to a minute.
- **Missed-task and reminder emails are sent.** Each channel decides from its own options, the audit sends the alert when it marks an occurrence missed, reminders reach tasks nobody had started, a skipped occurrence is no longer reported as missed, and an alert is neither lost nor sent twice when the server stops at the wrong moment.
- **A channel that fails no longer blocks the other channels** of the same task, and a deleted user in a group no longer receives its emails.
- **Task emails no longer repeat the link.** The "Ouvrir la tâche" button was followed by the same address written out in full; only the button remains (the plain-text version still carries the link).
- **Delegation emails show the dates in the French format.** The start and end dates were written with the server's locale (`03/15/2026`); they now read `15/03/2026`, like the other emails.
- **The task board always opens on "Today"**, and a task that already started can be saved from its edit screen.

### Security

- Dependencies refreshed (`glob`, `minimatch`, `@azure/msal-node`, `body-parser`, `multer`, `follow-redirects`). The 13 low-severity alerts left are reached through `deepmerge`, with no fixed version published.

## [1.2.2-beta.10] - 2026-11-10

Tenth beta of 1.2.2, for testing only (pre-release, `beta` Docker tag, never `latest`).

**Database migration:** none. The migrations folder is unchanged since beta.7 (`20261106181704_baseline`).

### Added

- **Profile photos on todos.** The person in charge of a todo, and the person who completed it, now show their profile photo (their initials when they have none).

### Changed

- **A more modern period selector.** The "Today / 7d / 30d / 90d" choice of the task board and of the analytics page is now a pill with the selected option filled with the accent colour, and the analytics page says "Today" (Aujourd'hui) instead of "Auj.".

## [1.2.2-beta.9] - 2026-11-10

Ninth beta of 1.2.2, for testing only (pre-release, `beta` Docker tag, never `latest`).

**Database migration:** none. The migrations folder is unchanged since beta.7 (`20261106181704_baseline`).

### Fixed

- **Missed-task alerts no longer flood the inbox on the first run.** Since the missed-task alerts started working, the audit notified every missed occurrence of its 90-day look-back at once, because none of them had ever been announced. An occurrence is now still marked missed, but it only triggers an alert within 48 hours of its deadline (the audit and the hourly job). An alert is therefore still sent after an outage shorter than two days, and never for an old occurrence. Installations that already received that burst when updating will not receive it again: the alerts sent are recorded.

### Changed

- **The Windows installer now targets PostgreSQL 18.** The local PostgreSQL it provisions, the service name it waits for (`postgresql-x64-18`) and the pinned installer (18.6-5, SHA-256 checked) move from 17 to 18, which fixes the 28 vulnerabilities of the August 2026 PostgreSQL releases. An installation made by an earlier installer keeps its PostgreSQL 17: moving it to 18 is a major upgrade (`pg_upgrade` or dump and restore) that the installer does not do. The Docker stack was already on PostgreSQL 18.
- **The Docker image is rebuilt on a fresh base at each release.** The release workflow now pulls the latest `node:*-alpine` and replays `apk upgrade`, so a release no longer ships a cached Alpine layer without the latest security fixes (for example the musl fix CVE-2026-107891). The PostgreSQL 18 image of the CI is no longer pinned to 18.1.

## [1.2.2-beta.8] - 2026-11-09

Eighth beta of 1.2.2, for testing only (pre-release, `beta` Docker tag, never `latest`).

**Database migration:** none. The migrations folder is unchanged since beta.7 (`20261106181704_baseline`).

### Added

- **Last run of each job on the Jobs page.** The page now shows, for every scheduled job, the result of its last run (success, failed or already running), when it ended and how long it took. It is kept in memory, so it is empty after a restart.

### Fixed

- **A channel that fails no longer blocks the other channels of the same task.** A channel whose stored configuration cannot be decrypted, or whose delivery fails, used to stop the whole notification: the channels after it were never tried. Each channel is now attempted on its own and the failures are logged. A missed-task alert, or a notification sent with delivery awaited, still reports the failure once every channel has been tried.
- **A missed-task alert can no longer be lost for good, or sent twice, when the server stops at the wrong moment.** The missed-task alerts (the audit and the hourly job) used to record "already sent" before or after sending without a way to recover. They now take a short claim of five minutes: if the server stops between claiming and sending, the alert goes out again once the claim has expired instead of staying silent for ever. In the rare case where the send had succeeded but could not be recorded, the alert can arrive twice. Receipts already in the database keep working.
- **A failure is announced once, whichever way it is recorded.** Saving a failed occurrence again from the task screen already stayed silent, but the status API (`POST /status`) sent the alert again on every call, so a client that retried a request notified the channels again. Both now follow the same rule: the alert goes out when an occurrence becomes failed, never when it is already failed.
- **A task reminder that could not be delivered is retried.** The failure used to be swallowed, so the reminder was never tried again. It is now freed and retried at the next run (every 15 minutes) until the deadline has passed.
- **The Azure AD switch and LDAP sign-in are now read and saved correctly.** The Authentication page sends the "enabled" switches as text, and the setting for Azure AD refused it. LDAP sign-in compared the stored value to the text `true` while the setting is saved as a real true/false value, so it could stay off after being enabled. Settings that hold a switch now accept `true`/`false` in both forms and always store a real boolean. Values already in the database keep working.
- **A secret that was never filled in no longer looks as if it were set.** The SMTP password, the API keys and the SSO secrets showed the mask (`••••••••`) even when nothing was stored. They now appear empty until a secret exists, and show the mask only then. Saving a form without touching a stored secret still keeps it.
- **A deleted user in a group no longer receives the group's notification emails.** Members of a group were not checked for deletion or for a missing address when a task notification was sent by email. Task notifications and the automatic export now resolve their recipients in one place: deleted users and users without an address are skipped, invalid ids are ignored, and addresses are de-duplicated (case-insensitively).
- **Automatic export emails now reach the super administrators.** The `admin` recipient of the automatic export (the default, and the "Admin" button) was passed as a user id and never matched anyone, so the email went to nobody. It now means every super administrator. Installations with the export email enabled will start sending it to their super administrators after the update; remove `admin` from the recipients to avoid it.
- **One stored value that no longer fits its rules can no longer break the settings page.** The page and the jobs that read it now use the default of that setting and log its name (never its value) instead of failing.
- **A job lock can no longer be released by a run that no longer owns it.** Each lock now carries a unique token and is released with an atomic compare-and-delete, so a run whose lease expired cannot free the lock of a newer run and let a third one start.
- **A task reminder is no longer sent twice.** Each reminder is claimed in the `notifications` table (task, row and occurrence, keyed on the deadline) before it is sent, so two runs on the same window cannot both send it. The claim is freed if dispatching fails, so a later run can retry.
- **A todo reminder is no longer lost when the inbox write fails.** The todo is only marked as reminded once at least one recipient has it in the bell; otherwise it is retried on the next run. A todo shared by several people is marked once one of them has it, so the others are not reminded twice.
- **Running a job by hand now tells the truth.** The jobs page used to report success even when the job had failed or when its lock was already held. It now shows an error with the reason (already running, or the error message of the failed job). A job that catches its own errors (backups, exports, health check) is still reported as run.
- **Every scheduled job is now locked, with a lock duration suited to the job.** Only the missed-task alerts and the reminders were locked: the audit, the automatic backup and export, the cleanups and the health check could overlap with themselves (or with another instance) when a run was slow. The audit that runs at startup now takes the same lock as the one that runs every five minutes. Backups and exports hold their lock for up to 30 minutes, so after a crash the next run may wait for it to expire.
- **A job that fails no longer ends in an unhandled error.** All jobs, run by the schedule or by hand, report the same result (success, failed, already running) and a failure is logged once. Running a job by hand while Redis is down now answers with a clear failure instead of an error page.
- **The scheduler on/off setting is read the same way everywhere.** It was read in four different ways, and a missing value meant "on" at startup but "off" elsewhere. Every reader now uses the default of the settings (on).
- **The Jobs page no longer shows "System Job" for the audit-log and refresh-token cleanups.** Names, schedules and descriptions of the 13 jobs are declared once.

### Changed

- **One module reads, writes, encrypts and masks every setting.** Reading a setting is now typed from the settings registry instead of a type asserted by each caller, the true/false rule is declared once instead of six times, and the push keys go through the same code. The SMTP host can now be saved empty, which is its default.
- **The settings controller is split.** The SSO connection tests and the logo/favicon uploads moved out of the controller into their own modules (routes, roles and responses unchanged), the public settings list is now a `public` flag on each setting in the registry, and form rules repeated across the settings pages are declared once.
- **The first-start wizard saves its choices like any other setting.** The to-do list switch, the language and the time zone go through the settings module instead of being written straight to the database. A value the settings refuse is logged and no longer risks the setup itself.
- **The email settings page saves in one request.** It used to send one request per field, each with its own message. The whole form is now saved together, and the form is only marked as saved once the server has accepted every field.
- **Transitive dependencies refreshed.** `npm audit fix` updated the lockfile (public holidays data, time zones, date handling, test tooling). 13 low-severity alerts remain, all reached through `deepmerge` by build and test tools and by the SendGrid client; fixing them would force a breaking downgrade of the SendGrid package.
- **No visible change: the notification and schedule code is simpler.** The country, the default time window and the "from completion" rule were rebuilt by hand in six places (the audit, the reminders, the missed-task job, the task board, the preview and the execution status), each with its own fallback values. They now come from one place and from the defaults of the settings. The "already sent" receipts are handled by one module, and the Slack, Teams, Telegram and Discord channels share one sender (HTTP status check, `Retry-After`, escaping and secret redaction are unchanged).
- **A PostgreSQL test for the delivery claims.** `npm -w backend run test:notifications:postgres` checks the lock, the unique constraint, two runs at once and the recovery of an expired claim on a disposable database named `taskmaster_notifications_test`. It is not part of `npm test`.
- **No visible change: one shared way to run a job.** Jobs register with a single runner instead of a table of runners, a table of descriptions and a fallback that lost the result. The two job types of the front end are merged into one.

## [1.2.2-beta.7] - 2026-11-06

Seventh beta of 1.2.2, for testing only (pre-release, `beta` Docker tag, never `latest`).

**Database migration:** none. The migrations folder is unchanged since beta.6 (`20261106181704_baseline`).

### Changed

- **Failure and missed-task emails now carry the checklist.** When the task has steps, the mail lists each one with what was ticked or typed (`✔`, `✘`, or `○` when it was left empty), and a missed task lists what had to be done. Photo steps are left out. The mail also gives the procedure link and, for a failure, the assignee and due date of the corrective action, so a helpdesk ticket holds the whole context. Slack, Teams, Telegram and webhook messages get the same lines.
- **Clearer notification titles.** `Tâche en retard (Manquante)` becomes `Tâche non réalisée`, a space now precedes the colon (`Échec de tâche : …`) and the date is written `05/11/2026` instead of `2026-11-05`. The date still makes each occurrence a distinct subject, so a helpdesk keeps opening one ticket per occurrence. **A helpdesk rule that matches the old subject (for example `Tâche en retard (Manquante)` or `Échec de tâche:`) has to be updated.**

### Security

- **`glob` and `minimatch` updated to their fixed versions (14.0.4 and 11.0.5)** through targeted overrides, without moving `archiver` to its ESM-only version 8. Findings reported by `npm audit` go from 36 (29 moderate) to 13, all low. The backup and export tests pass unchanged.
- Left open on purpose: `deepmerge` (reached through `@sendgrid/mail` and `date-holidays`), because no fixed version has been published. The secondary `backend/package-lock.json` is not touched here: re-resolving it moves about 3,000 lines of unrelated versions.

## [1.2.2-beta.6] - 2026-11-06

Sixth beta of 1.2.2, for testing only (pre-release, `beta` Docker tag, never `latest`).

**Database migration:** the migrations are folded again into one file, `20261106181704_baseline`, which adds `task_notifications.reminder_offset_minutes` (default 60 minutes, so existing reminders do not change). Run `prisma migrate deploy` before starting the new version: the Docker image, the Windows installer and `update.bat` already do. Existing installations, from beta.5 or older, keep their data.

### Added

- **Reminder delay per channel.** Ticking "Reminder" on a task channel now shows how long before the end of the task period it goes out, from 15 minutes to 24 hours by steps of 15 minutes. Existing reminders keep their one-hour delay.

### Changed

- **New design for task emails.** Failure, missed-task and reminder emails now have a clear layout, one colour per event, the deadline and a button to open the task. Their subject does not change, so helpdesk rules keep working.

### Fixed

- **Reminders were never sent for tasks nobody had started.** The reminder job only looked at occurrences already marked running, and judged them on their start date. It now computes every open occurrence from the schedule, including weekly, monthly, yearly and from-completion tasks, and reminds before the deadline. Skipped occurrences get no reminder.

- **A task that already started could not be saved from its edit screen.** The edit form refused the task as soon as its start date was in the past, and "Save changes" then sent you back to the task without saving anything and without a message. A date the task already has is now accepted (a changed date is still checked, and an unchanged one is no longer sent to the API, which refused it), an invalid form shows an error, and the screen stays open when saving fails.

- **A skipped occurrence was reported as missed.** The audit ignored the "skip" and "move" exceptions of a task, so a day skipped on purpose was marked as missing and sent a missed-task alert.

### Security

- **Dependency scan back to green on the backend.** The secondary `backend/package-lock.json` was behind the root one and still listed `@azure/msal-node` 5.6.0, `body-parser` 2.3.0, `multer` 2.4.0 and `follow-redirects` 1.16.1 (4 high findings). It now matches the versions already shipped (7.1.1, 2.4.0, 2.5.0, 1.16.2), and `backend/package.json` pins `body-parser` and `multer` like the root one. The shipped application does not change.
- Moderate and low findings left on purpose: `deepmerge` (no fixed version exists), and `glob`/`minimatch` inside `archiver` and the Jest tooling (the fix is `archiver` 8, which is ESM-only and would break the CommonJS backup code).

### Removed

- The email alert and reminder settings that no screen used (`email.alerts.*`, `email.reminders.*`). The reminder delay now belongs to each channel of a task. Rows left in the database are ignored.

## [1.2.2-beta.5] - 2026-11-04

Fifth beta of 1.2.2, for testing only (pre-release, `beta` Docker tag, never `latest`). No database migration.

### Fixed

- **Missed-task and reminder emails were never sent.** The alert job and the reminder job also required two global switches (`email.alerts.missingTasks`, `email.reminders.enabled`) that no screen could turn on, so they stayed off whatever the notification channels said. Each channel now decides on its own, from its "missed task" and "reminder" options: ticking them is enough. Existing values of the two global switches are ignored.
- **Clearer backend logs.** The missing-tasks job no longer names the wrong setting when it runs. A notification skipped because its channel is disabled, or because the email has no recipient, now leaves a warning.

## [1.2.2-beta.4] - 2026-10-30

Fourth beta of 1.2.2, for testing only (pre-release, `beta` Docker tag, never `latest`).

### Fixed

- **The task board always opens on "Today".** The date range saved from a previous visit (7 days, 30 days...) is no longer restored, so running tasks are no longer hidden on arrival. Only the "show completed" preference is remembered.
- **Missed-task emails were never sent.** The audit marks missed occurrences as `MISSING`, but the alert job only looked at `RUNNING` ones. The audit now dispatches the "missed" notification when it creates the `MISSING` occurrence (still gated by `email.alerts.missingTasks`).
- **Silent email failures are now logged.** A task notification email that is not sent (email disabled, provider error, open circuit breaker) now leaves a warning in the backend logs.
- **Notification channels used by tasks.** Each channel shows how many tasks notify through it, and turning it off or deleting it asks for confirmation first (deleting a channel removes it from those tasks). The cards of a row now keep their buttons aligned when one of them carries a badge.

## [1.2.2-beta.3] - 2026-10-27

Third beta of 1.2.2, for testing only (pre-release, `beta` Docker tag, never `latest`). `1.2.2-beta.1` and `1.2.2-beta.2` have no GitHub release (a browser regression check, then the MSI build, failed); this beta carries their changes plus the Windows installer.

### Added

- **Windows installer in the release.** Every tagged release now builds the unsigned `Taskmaster-<version>-x64.msi` and attaches it, with its `SHA256SUMS`, to the GitHub release. A pre-release such as `1.2.2-beta.2` is packaged with the MSI version `1.2.2.3`, and installing another build of the same version over it is now treated as an upgrade.

### Fixed

- The Windows installer build failed because two WiX files it needs were never committed; they are now part of the repository.
- The corrective action browser test now provides the `canUpdate` flag the page relies on to show the close button.

## [1.2.2-beta.1] - 2026-10-27

Beta of 1.2.2, for testing only: it is published as a pre-release and under the `beta` Docker tag, never as `latest`. **Database migrations** run automatically on start: the previous migrations are now folded into a single guarded file (an existing installation only runs the parts it is missing, an up-to-date one skips everything), and it carries the new changes (`todo_reminder_email_default_on`, `corrective_action_group_assignee`, `group_member_lead`). They only add or relax columns, so existing data is untouched. If you run the backend by hand, apply them with `prisma migrate deploy` before starting.

### Added

- **Assign to a team.** A shared searchable picker (Teams first, with their member count, then People) replaces the plain lists. A todo goes to one person or to one team, never both; every member of the team is notified when a todo is created for it or handed to it. The delegation panel uses the same picker, as a multi-select with "select all".
- **Corrective actions can go to a team.** Only managers can pick a team, which must belong to the task site; every member of the team sees the action and can close it, and the close button only shows to people who may use it.
- **Team leads.** A group can have several leads. A lead who is not a manager can hand out the todos assigned to their team, or to them in person, to a member of a team they lead or back to the team, and nothing else about the todo. New "Lead" badge and button in the members panel.
- **Todo notification channels** (Settings > Communication > Todo notifications): pick which configured channels (email, push, Slack, Teams, Telegram) the todolist uses on top of the bell, with a styled email for creations and assignments. The channels page shows which channels are linked to todos and asks for confirmation before disabling or deleting one. A group selector is available when creating a collective todo.
- **Bulk actions on the task list.** Managers can tick several tasks and delegate, deactivate, reactivate or delete them together, with the same confirmations as the per-task actions. Bulk delegation creates the same delegation on every selected task; a task that fails (for example an overlapping delegation) is reported without blocking the others, and the people concerned get a single summary email.
- Passkey onboarding: when passkeys are optional, a "No thanks" button remembers the refusal for that user on this browser.

### Changed

- The "Reminders" switch of the todo add-on is removed: the hourly due-date reminders run whenever the todolist is on, and each person still chooses their channels in "My reminders". "By email" there only covers due reminders and is now ticked by default for new accounts.
- The browser pop-up for todos (assignment, completion, comment) now needs a Push channel linked in "Todo notifications"; without one there is no pop-up.
- `GET /tasks/:id/execution/assignees` now returns `{ users, groups }` instead of a list of users.
- Prisma migrations are folded into one file at each release (`backend/scripts/squash-migrations.js`); the originals are kept in `backend/prisma/migrations-archive/`.
- Delegation dates and times follow the app language with a 24-hour clock instead of the browser's native input. The measure field of a task step no longer shows the browser's spin buttons.

### Fixed

- The analytics no longer show stale counts after a task is validated or failed: a period opened just before used to keep the old numbers (0 %) for a minute while a period never opened showed the new ones.

## [1.2.1] - 2026-10-26

Two database migrations (`site_country`, `site_timezone`) run automatically on start; they only add an optional column to the sites table, so existing data is untouched. If you run the backend by hand, apply them with `prisma migrate deploy` before starting. Browser pop-up notifications now work: devices that were "active" in the browser but unknown to the server register themselves again on the next visit.

### Added

- New **Personalization** settings tab (Settings > Application) that groups the appearance (display mode, accent colour) with the branding: application name and subtitle, logo, favicon, and the login screen.
- Login screen customization: wallpaper (PNG, JPEG or WebP up to 10 MB) with adjustable blur and darkening, a frosted-glass form with adjustable transparency (40–100 %) and a live preview, a custom sub-heading and an optional notice shown under the form.
- Optional dark-mode logo, used by the sidebar and the login screen when the interface is dark.
- Left or centred alignment, chosen separately for the sidebar logo and for its title and subtitle.
- Custom accent colour (any `#rrggbb`, with a contrast warning) next to the preset colours; it overrides the theme colour for every user. A "Restore defaults" button resets the branding form.
- **Per-site country and default timezone.** A site can use its own country (public holidays and business days) instead of the global one, and its own default timezone for new tasks. Both are optional: a site left on "global setting" keeps following Settings > General, and its card shows the country it uses. Existing sites and tasks are unchanged.
- Subtasks can be added while creating a todo (More options > Subtasks); they are created right after their parent, in the order typed.
- Todo list: a **P** (private) / **C** (collective) marker before each todo, a priority filter next to the due-date filter, and an info button next to History that explains the priority colours and the markers.

### Changed

- Replaced or removed logo, favicon, wallpaper and dark-logo files are now deleted from the server instead of piling up in the uploads folder (removing an image used to leave the file behind).
- The public branding endpoint now returns the registry defaults for settings that were never saved, so the title and subtitle show up on a fresh install.
- The first-admin setup allows 3 attempts per 5 minutes per IP (was 1) and the rate-limit message says how long to wait.
- The settings page header and the tab header stay pinned while scrolling, and the settings menu scrolls on its own on small screens.
- Saving the branding or an auto-saved general setting now shows a single confirmation toast instead of two.
- Windows installation documentation now includes Windows 11 or later alongside Windows Server 2019 or later (x64), and distinguishes the application's offline-mode default from the MSI's fresh-install default.
- Docker update documentation explains automatic Prisma migrations, failure handling, volume preservation and the explicit image pull required for registry updates.
- Holidays, business days and the missed-instance audit now use the country of each task's site, falling back to the global country. Changing the global country asks for confirmation and lists the sites that follow it; the holidays preview in Settings > General can show a given site's calendar.
- A task is now created on the site selected in the header (when the user belongs to it), not always on the user's default site. The creation preview and the wizard's default timezone follow the same site.
- Todo list redesign: softer cards with chip-style date, assignee and subtask progress, a segmented Private / Collective switch, a compact creation field that sits above the tabs and expands when used, and a clearer "completed in the last 24 hours" section.

### Fixed

- Dates in the Todo pages, the API key expiry and the corrective action due date now follow the language chosen in the app (dd/MM/yyyy in French) instead of the browser's locale.
- A tab left open across a server restart, a sleep or an update no longer stays stuck on "Failed to fetch dynamically imported module": the page reloads itself once.
- The MFA setup dialog no longer overflows (the authenticator option text now wraps), the group members panel has proper side padding, and site cards line up their statistics when only some have a description.
- Docker update script now pulls the app image (or builds it explicitly), requires a successful database backup, updates only the app and waits for it to become healthy. Compose reads `.env` without executing it as shell code.
- Windows source update script now installs from the workspace lockfile, loads the database environment for Prisma 7, applies existing migrations with `prisma migrate deploy`, builds the application and stops on any failed step.
- Windows source updates now require a validated PostgreSQL dump before Git/dependency changes, using a standalone helper and restricted backup permissions. Docker updates also preserve Todo attachments and exports when introducing their persistent volumes.
- Production and local-build Compose stacks now persist Todo attachments and exports and initialize volume ownership for the non-root app. PostgreSQL health checks use the configured account; the development stack explicitly stores PostgreSQL 18 data in its named volume.
- Browser pop-up notifications could never be activated: the subscribe and unsubscribe requests were refused with a 400 error, so no device was stored on the server and disabling a device left it stuck on "active". Subscriptions are now validated and stored, a device registered while the bug existed repairs itself on the next page load, and disabling always removes the browser subscription. The "push service error" shown by Brave now explains how to enable Google push messaging.
- On the Todo page, the "Open", "Overdue" and "Due today" counters add up both tabs but only displayed the current one; clicking one now opens the tab that holds the todos it counts.

### Security

- Dependency audit: `npm audit` reports 0 vulnerabilities. Upgraded `@azure/msal-node` to 7.1.1 (Entra ID login no longer risks disclosing authorization-code parameters to an attacker-controlled endpoint) and `nodemailer` to 10.2.1; pinned patched `body-parser`, `multer` and `fast-uri` versions via overrides.

## [1.2.0] - 2026-10-21

First stable release of 1.2.0, including the changes tested in 1.2.0-beta.1 through beta.5 and the fixes made since. The notes below cover the upgrade from 1.1.10.

Three database migrations (`todolist_v2`, `todo_reminder_email_opt_in`, `task_delegation_indexes`) run automatically on start. Existing tasks and todos are kept; todo email reminders are turned off until each person enables them in the Todo reminder preferences. Existing `.env` files are never rewritten on upgrade. This stable release publishes the Docker tags `1.2.0` and `latest`.

### Added

- Optional native HTTPS: set `TLS_CERT_FILE` and `TLS_KEY_FILE` in `.env`. Installer health checks and `verify-installation.ps1` support both HTTP and HTTPS.
- Todo v2: assignment of collective todos, taking or releasing a todo, an assigned-to-me filter, an optional due time and a reminder lead time from 15 minutes to one week.
- Personal reminder preferences for browser pop-ups and email, with a choice of reminders for all collective todos or only assigned ones. Email is opt-in; reminders also require the Reminders add-on, and email requires email sending.
- Notification center in the header for reminders, assignments, completions and comments, with an unread count and mark-all-as-read. Read notifications are purged after 30 days, all notifications after 90 days.
- Persistent Web Push subscriptions and automatically generated VAPID keys, kept across restarts. `.env` VAPID keys still take precedence; browser pop-ups require HTTPS or localhost.
- Todo quick add understands dates, times and priorities in English and French (`@tomorrow @14:30 !urgent`, `@demain @14h30 !urgente`), with an explanatory popover and more options at creation.
- Searchable, paged history of completed todos. Each todo supports comments and attachments (PNG/JPEG/WebP and PDF, 5 MB per file, up to 10 files per todo).
- Manual todo ordering within a priority by drag and drop or Alt + arrow keys, automatic refresh every 30 seconds, overdue/due-today badges and a reminder when opening the application.

### Changed

- Documentation rewritten in English and checked against the code. It now has a getting-started guide, a reference of every environment variable, an API keys guide and a CONTRIBUTING guide, and new light and dark screenshots with demo GIFs. Outdated guides were removed or merged: `QUICKSTART.md`, `SETUP.md`, `SECURITY_AUDIT.md`, `notes-api-keys.md`, `docs/TIPS.md`, `docs/local-db.md` and the backend security notes.
- The Vite dev server and `vite preview` forward `/api` to `TASKMASTER_API_URL` (default `http://localhost:3000`, unchanged).
- `DATABASE_POOL_MAX` (default 10) and `DATABASE_STATEMENT_TIMEOUT_MS` (default 0, no limit) tune the PostgreSQL connection pool; connections now time out after 10 s instead of waiting forever.
- Redis reconnects with a delay capped at 5 s and logs a connection error once instead of on every attempt.
- Session and passkey-policy checks read settings through the cache, which cuts database queries on every session cache miss.
- An API key whose scopes cover a route is no longer also checked against the human role list; routes without a required permission still reject API keys.
- New migration `task_delegation_indexes` adds indexes on `task_delegations`. It only adds indexes and is safe on existing data.
- End-to-end tests run serially, since the suites share one database and no longer fail now and then: they wait for the audit rows written after a response, and a timing assertion allows for timer jitter.
- The task board, tasks, Todo page and floating panel, settings, profile, corrective actions, audit log, header and sidebar have updated layouts. Task pages fit narrow screens and the audit pagination stays reachable.
- Screens, dialogs, validation messages, notifications and dates now follow the chosen language throughout the application (English and French).
- The sidebar entry "Liste de tâches" / "Todo List" is now simply "Todo" (French and English), so it no longer reads like the core Taskmaster tasks. Only the label changes.
- The setup wizard has a new design and scrolls on short screens, with the step buttons always visible.
- The analytics page has a new design: compliance gauge with status, execution breakdown, KPI tiles, executions per period stacked by status, a "Needs attention" list, searchable per-task ranking and clearer per-user ranking. Status colors are colorblind-checked and always paired with an icon and a label.
- Analytics TV mode is now a dedicated full-screen layout sized for a 1080p wall screen: large figures, live clock, auto-refresh every 30 seconds with the last update time.
- Analytics PDF reports are generated in JavaScript with pdfkit. Docker no longer bundles Chromium, and Windows no longer needs Microsoft Edge for exports. DejaVu Sans supports Latin, Greek and Cyrillic; unsupported characters, including Chinese and Japanese, appear as `?`.
- Failure emails include the occurrence date, priority, actor, failure comment, corrective action, description and task link, so they can feed a helpdesk mail collector. Multiple Email channels keep their own recipients.

### Removed

- Todo recurrence: repeating work belongs to the main application's tasks. Completing a todo no longer creates another one, and the API refuses `recurrence`. Existing stored recurrence values are kept and ignored.
- The unused `puppeteer` dependency and the `PUPPETEER_*` settings.

### Fixed

- Docker: backups failed with `spawn pg_dump ENOENT` because the image had no PostgreSQL client. The image now ships `postgresql18-client` (`pg_dump`/`pg_restore`, matching the Postgres 18 of the compose stack) and the security workflow checks it is present. Builds also work when all backend dependencies are hoisted to the root `node_modules`.
- `npm -w backend run start:prod` pointed to `dist/main`, which the build does not produce; it now starts `dist/src/main`.
- SSO: the Google, OIDC, Azure AD and SAML callback URLs were sent to the identity provider without the `/api` prefix, so the return from the provider did not reach the API. They are now `<BACKEND_URL>/api/auth/...`. If you registered the old form at your identity provider, replace it (see the authentication guide).
- Task board: the **Edit** button that lets a super admin correct a finished status never appeared, because it tested a role that does not exist. Reporting a task no longer shifts the dates in its row.
- Setup wizard: the language and the time zone chosen in the first step were not saved. They now become the instance default language and the scheduler time zone.
- `LOG_LEVEL` had no effect. It now sets the log level (default `info` in production, `debug` otherwise), and an unknown value stops the app at startup.
- Marking an occurrence as failed from the board or execution dialog now notifies its configured channels once. Editing the same failed occurrence does not notify again, and a channel failure does not block the status change.
- Plain HTTP installations no longer show a blank page: HTTPS upgrade directives and HSTS are only sent when the configured public URLs use HTTPS.
- Windows upgrades find the previous custom installation folder, including installations made by 1.1.9 or older, through Windows Installer component registration.
- Exports honor the configured directory, display its resolved path and generate manual downloads immediately. Files in the old export directory remain downloadable and subject to retention.
- Saving masked settings keeps existing passwords and API keys. Email and connection tests report provider errors; unreadable stored credentials ask for re-entry.
- Todo floating panel no longer lists subtasks as separate todos or offers collective deletion to members. Deleting completed todos keeps a completed parent with unfinished subtasks; quick add can set a time and reminder without an explicit date.
- Task creation reports an unreachable server in the selected language instead of the browser's raw fetch error.

### Security

- The incoming webhook (`POST /api/integrations/webhooks/incoming`) now follows the tasks API role rules: super admins can create, complete and delete tasks, managers can create and complete, and other human roles are refused. API key behavior is unchanged.
- Settings values, including SMTP passwords and API keys, are no longer logged in clear text. Failure email content is HTML-escaped.
- Web Push unsubscribe accepts the expected request body and only removes the caller's subscriptions.
- Dependencies and GitHub Actions were refreshed, including patched `follow-redirects`, `vite`, `react-router` and `fast-uri`. Docker follows `node:24-alpine` for base-image fixes; removing Chromium also removes its ffmpeg/libsndfile dependencies.

## [1.2.0-beta.5] - 2026-10-21

Beta of 1.2.0, for testing only: it is published as a pre-release and under the `beta` Docker tag, never as `latest`. Same features as 1.2.0-beta.4; this build removes Chromium from the Docker image.

### Changed

- The analytics PDF report is now generated directly in JavaScript (pdfkit) instead of through a headless browser. The Docker image no longer ships Chromium (and its ffmpeg/libsndfile dependencies), which removes the unfixable OS-level HIGH findings and makes the image much smaller; Windows no longer needs Microsoft Edge for PDF export. `PUPPETEER_EXECUTABLE_PATH` is no longer used by the application. The report embeds DejaVu Sans, so Latin, Greek and Cyrillic task names render correctly; characters that font lacks (for example Chinese or Japanese) are shown as `?`.

## [1.2.0-beta.4] - 2026-10-21

Beta of 1.2.0, for testing only: it is published as a pre-release and under the `beta` Docker tag, never as `latest`. Same features as 1.2.0-beta.3; this build only refreshes dependencies and the Docker base image.

### Security

- Dependencies refreshed so the security scan passes again: `follow-redirects`, `vite`, `react-router`, `fast-uri` (the backend override was pinned to a vulnerable version) and the backend/frontend lockfiles; the Docker image now follows `node:24-alpine` instead of a pinned 24.12.0 to pick up OS fixes.
- Routine dependency updates (npm minor/patch group, GitHub Actions, `mailgun.js` 14, `eslint-config-prettier` 10). `@nestjs/common` 12 and `@types/node` 26 are deliberately not adopted yet.

### Changed

- Docker build no longer fails when every backend dependency is hoisted to the root `node_modules`.

## [1.2.0-beta.3] - 2026-10-21

Beta of 1.2.0, for testing only (1.2.0-beta.1 and 1.2.0-beta.2 were tagged but never published): it is published as a pre-release and under the `beta` Docker tag, never as `latest`. **Additive database migrations** (`todolist_v2`, `todo_reminder_email_opt_in`) run automatically on start; existing rows keep working.

### Added

- The server can answer in HTTPS itself: set `TLS_CERT_FILE` and `TLS_KEY_FILE` in the `.env` file (a self-signed pair is enough, the browser then shows a certificate warning). Without them nothing changes. The installer health checks and `verify-installation.ps1` try HTTP then HTTPS (certificate ignored) on the local address.
- Todo list v2. **Additive migration `20261021000000_todolist_v2`** (runs on start; existing todos keep working).
  - Assignment: a collective task can be assigned (managers, from the form or the edit dialog); any member can take an unassigned task ("Je prends") or give back one they hold; a filter shows the tasks assigned to me; members may still only tick, take or release.
  - Time and reminders: an optional time of day and a lead time per task (15 min to 1 week, default one day). Each person chooses how to be reminded (notification center, browser pop-up, email — **email is off by default and each person turns it on for themselves**, migration `20261021010000_todo_reminder_email_opt_in`; and whether collective tasks of their groups remind them or only the ones assigned to them). Reminders require "Reminders" in Settings > General > Add-ons; email also requires email sending.
  - Notification center (bell in the header): reminders, assignments, completions and comments on collective tasks, with unread count and "mark all as read"; read notifications are purged after 30 days, any after 90.
  - Browser pop-ups: Web Push subscriptions are now stored in the database (they were lost at each restart) and the VAPID keys are generated on first use and kept in the settings (`VAPID_PUBLIC_KEY`/`VAPID_PRIVATE_KEY` in the `.env` still win). Browsers only allow pop-ups over HTTPS (or localhost): serve the application in HTTPS (`TLS_CERT_FILE`/`TLS_KEY_FILE`) to use them.
  - Badges with the number of late or due-today tasks on the floating button and the sidebar, and a one-time reminder when the application is opened.
  - Quick add: type `Call the supplier @tomorrow @14:30 !urgent` (French words work too: `@demain @14h30 !urgente`, `@+3j`, `@lundi`); a "more options" panel on the form sets notes, time, lead time and assignee at creation; an info button next to the field explains these words with examples.
  - History of completed tasks (search, paging) beyond the 24 hours shown on the list.
  - Comments and attachments (images PNG/JPEG/WebP and PDF, 5 MB, 10 per task) on each task, stored in `<data>/storage/todo-attachments`.
  - Manual order inside a priority by drag and drop or Alt + arrow keys; the lists refresh by themselves every 30 seconds; the floating button gets the same undo-on-delete and priority dots as the page; "Delete all" now keeps a ticked parent that still has unticked subtasks; the reminder mail links to the list.

### Removed
- Todo list: recurrence (added in 1.1.10). The todo list stays a simple list; repeating work belongs to the tasks of the main application. Ticking a todo never creates another one any more and the API refuses `recurrence`. Existing todos keep their stored value, which is simply ignored (no destructive migration).

### Fixed
- Push notifications: unsubscribing from the browser sent a body the server did not accept, and subscriptions of another person could be removed by endpoint.
- Failure notifications were never sent from the application: marking an occurrence as failed from the task board or the execution dialog (`POST /tasks/:id/status`) did not notify the channels configured on the task; only the old `POST /status` route did, and no screen uses it. Marking an occurrence as failed now notifies once (saving the same failed occurrence again, for instance to edit the comment, does not send another mail), and a failing channel never blocks the status change.
- The notification mail now carries what a helpdesk ticket needs: the subject includes the occurrence date (one distinct ticket per failure), and the body lists the task, date, priority, who marked it, the failure comment, the corrective action created with it, the description and a link to the task (`FRONTEND_URL`/`BACKEND_URL`). Values are HTML-escaped (a task name containing markup was injected as is). To feed GLPI, put the address of its mail collector in "Custom emails" of the Email channel; two Email channels on the same task, each with its own recipients, are sent independently.
- Task creation: when the server cannot be reached the preview now says so in plain words (and in the chosen language) instead of showing the browser message "Failed to fetch".
- White page when the application is opened over plain HTTP from another computer (`http://10.1.1.167:3000`): the security policy told the browser to upgrade every request to HTTPS, so no script or style loaded. `upgrade-insecure-requests` and HSTS are now only sent when `BACKEND_URL`/`FRONTEND_URL` are HTTPS; the rest of the policy is unchanged.
- Translations: many screens were written in one language only (English or French) and ignored the language setting. They now follow it (English and French): the task creation wizard (every step, the recurrence options, the validation messages and the toasts), the task list, details, edit and archive pages with their dialogs and side panels, the whole Todo list, Users (list, form, password dialogs, Guest TV links), Groups (list, form, members), the profile page with the MFA and passkey dialogs, Analytics (tabs, summary, thresholds, exports), the API keys and the system restore screens, the bulk schedule creator, the first-start setup wizard, the change-status dialog of the board, the "system unavailable" page, the loading skeletons and the screen-reader labels of the dialogs, sheets, sidebar and theme/language toggles. Dates follow the chosen language too (calendar, "PPP" dates, delegation periods), and form validation messages that carry a translation key are translated when displayed. The wizard's last button reads "Confirmer et créer" in French. Technical identifiers, placeholders such as `smtp.example.com` and the unused `SettingsDialog` mock were left as they are.
- Todo list floating button: it listed subtasks as tasks of their own and offered "delete" on collective tasks that only managers may delete.
- Windows MSI: an installation made by 1.1.9 or older (which never recorded its location) was not recognised: the install-folder page offered `C:Program FilesTaskmaster` even when Taskmaster lived elsewhere (`D:Taskmaster`), so forgetting to change it installed a second copy. The previous folder is now found through Windows Installer's own component registration, and the page starts on it. 1.1.10 and later also record it in `HKLMSOFTWARETaskmaster`.
- Exports ignored the "Export directory" setting and were written to `<data>ackupsexports`, inside the database backups folder. They now go to the configured folder (default `<data>exports`, relative paths resolve against the data folder), the settings page shows the full resolved path, and the manual export notification shows where the file was written. Files already in the old folder remain downloadable and are still purged by the retention job (only `export_*` files are ever deleted).
- The manual export button (Backup page) queued a job but then looked for a file name the queue never returned, so the download link was broken. The export is now generated on the spot and returns its name and path.
- Saving the Email settings page replaced the stored SMTP password (and any other secret shown masked: API keys, LDAP/OIDC secrets) with the mask `••••••••` itself, so mail stopped working after the page was saved, typically after an upgrade. A sensitive value sent back as the mask now means "unchanged" and is never stored.
- The "send a test email" and "test connection" buttons announced success even when the mail was not sent (the providers swallow their errors). They now fail with the reason (authentication refused, host not found, connection refused/timeout, TLS/certificate, sender or recipient rejected, unreadable stored password) shown in the notification.
- A stored mail credential that cannot be decrypted now gives "enter the password / API key again" instead of an opaque server error.

### Security
- Every saved setting was written to the server log in clear (`DEBUG SET: key = value`), including SMTP passwords and API keys. That line is removed.

## [1.1.10] - 2026-10-19

Feature and security release for 1.1.9. **Three additive database migrations** (`guest_views`, `todo_priority`, `todo_subtasks_recurrence_reminders`) run automatically on start; existing rows keep working. Existing `.env` files are never rewritten on upgrade.

### Added
- Todo list: a task can be edited (title, due date, and the group for collective tasks) from a pencil button next to the delete button; clearing the due date or moving a collective task back to the whole site is supported (`PATCH /todos/:id` accepts `dueDate: null` and now `groupId: null`). The row buttons are always reachable on touch screens and by keyboard instead of appearing only on mouse hover.
- Todo list: a priority (low, normal, high, urgent) shown as a coloured dot and used to sort the list, free-text notes, one level of subtasks with a done/total counter, and recurrence (daily, weekly, monthly: ticking a recurring task creates the next one, with its subtasks unticked, on the next date that is not in the past). Tasks can be searched and filtered by due date (late, today, this week), due dates read "Today", "Tomorrow" or "Late by 2 d", a title is renamed with a double-click, the `n` key jumps to the new-task field, the tabs show how many tasks are open, and "Delete all" empties the ticked tasks of a tab. A ticked collective task shows who ticked it. Database: additive migrations `20261020000000_todo_priority` and `20261020010000_todo_subtasks_recurrence_reminders` (existing tasks become normal priority, no recurrence).
- Todo list: optional email reminders (Settings > General > Add-ons, off by default, needs email sending enabled). An hourly job (`todo-reminders`) sends one digest per person for the tasks due within 24 hours that were not reminded yet: private tasks go to their owner, collective ones to the members of their group (or to their creator when they are for the whole site). A task is reminded once; changing its due date re-arms it, and a failed send is retried.
- Windows MSI remembers where it was installed (`HKLM\SOFTWARE\Taskmaster`: `InstallDir`, `DataDir`). On an upgrade the install-folder page starts on the existing location instead of the default (still editable) and the data folder holding `config\.env` is found again rather than the installation being treated as new. Installs made before this version have no stored value: choose the folder once.
- Guest TV links come in two kinds: a **dashboard** link (the task board, as before) and an **analytics** link (overview and per-task compliance in TV mode, with no per-person tab, no reports and no exports). When creating the links of a site you choose to create one or both; a site holds at most one of each. Each link opens only its own screen: the analytics page was already designed for TV mode but neither the route nor the API allowed a Guest to reach it. Database: a nullable `users.guest_view` column (migration `20261019000000_guest_views`, additive; existing TV accounts become dashboard links).
- Managers get Settings, limited to Security (Users and Groups): no other tab, and no settings API call. On the sites they are attached to, and only there, they can create, edit, reset the password of, delete and restore `USER` and `MANAGER` accounts, manage groups and their members, and manage guest TV links. Users are managed only from Settings > Security (there is no separate "Users" menu entry).
- The users page can list soft-deleted accounts ("Show deleted accounts") so they can be restored. The `includeDeleted` parameter was sent by the interface but ignored by the API, so deleted accounts were never listed.
- Windows MSI: `TASKMASTER_BACKUP_PATH` property to put the backup archives outside `ProgramData` (absolute path or UNC share, created and checked before installing). Blank keeps `ProgramData\Taskmaster\backups`.
- Windows MSI: optional "PostgreSQL bin folder" field (`POSTGRES_BIN_PATH`, written as `PG_BIN_PATH`) so backups find `pg_dump.exe` on the first install. Blank keeps the automatic detection (the installer records the newest local PostgreSQL if one exists); a non-empty folder is checked for `pg_dump.exe`/`pg_restore.exe` before anything is installed.

### Changed
- Collective todos: members of the task's group (anyone, for a task of the whole site) can now tick it, and every role sees the Collective tab. Creating, editing, renaming and deleting stay reserved to managers and above, and a member can change nothing but the checkbox.
- Todo list: ticking a task is instant and rolled back if the server refuses; deleting hides the task for 5 seconds with an "Undo" button before it is really deleted. The ticked section is labelled "last 24 hours", which is what it always showed.

### Security
- Todos: update and delete only looked a task up by its id, so someone on one site could change or delete a collective task of another site by guessing its id; they now answer "not found" for a task outside the caller's site. The group given when creating or editing a task is also checked: it must exist and belong to the site.
- Analytics were not limited by site: every figure (overview, trend, per task, per user, and the CSV/PDF exports built from them) covered all sites whoever asked, so a manager or a user of one site saw the compliance of the others. They are now restricted to the caller's sites (a super administrator still sees everything, or the site they selected), which is also what keeps an analytics TV link to its own site. An account with no site sees nothing.
- A Guest (TV) account could read much more than the board: the user directory with e-mail addresses, groups and their members, analytics (including the CSV/PDF exports), todos, task details and procedure files, and it could call the endpoints that never used `RolesGuard` (push, MFA, passkeys). Protection was "allow by default, exclude per controller". Both authentication guards now refuse a Guest on every route except `GET /auth/session`, `POST /auth/logout`, `GET /tasks/board` and `GET /sites`, matching the route pattern Express resolved (casing or `//`/`..` spellings cannot reach another route). A test walks every controller of the code base and fails if any other route becomes reachable. The Guest role also loses its `USER_READ`, `EXPORT_READ` and `SCHEDULE_READ` permissions, never shows the navigation even outside TV mode, and no longer requests the user and group lists.
- The "Guest TV Links" dialog produced `/login?u=…&p=…` links that the login page has ignored since the URL auto-login was removed (passwords in URLs), while still displaying the password. It now issues a one-time link (`/login?guest_ticket=…`): a 256-bit ticket stored only as a hash, valid once for one screen and for at most 24 hours, replaced by any newer link for that screen, and only able to sign in a live Guest account. Managers can only issue links for the guests of their own sites. "Reset" now also signs the screen out.
- A passkey requirement can no longer lock a TV screen out: no passkey policy applies to Guest accounts.
- A manager could change the groups of other sites: rename or delete them, add or remove their members, read their members, and put any account (administrators, TV accounts, people of other sites) into a group; only moving a group between sites was checked. Every group read and change now requires the group to be on one of the manager's own sites (read from the database, not from the token), and a manager can only add `USER`/`MANAGER` accounts attached to the group's site.
- A manager could act on any account through the API: reset the password of a `SUPER_ADMIN` and sign in as them, or delete, restore and edit administrators and accounts of other sites. Update, delete, restore and password reset now check the target: managers are limited to `USER` and `MANAGER` accounts that share a site with them, and never touch `SUPER_ADMIN` or guest accounts. Creation is restricted to the manager's own sites, and the site is validated before the account is created (a missing site no longer leaves an account without site).
- Guest TV links (list, read, create, regenerate, revoke) are limited to the manager's own sites; a manager could previously regenerate or revoke the link of any site.
- Dependency audit: `npm audit` (production and development, both workspaces) reports 0 vulnerabilities. The last advisory (`braces`, GHSA-vfj7-8cjw-p6xm, no patched release exists) is removed by dropping the packages that pulled it in: `ts-loader` 9.6.2 (uses `picomatch`) and `@types/jest` 30, which aligns the types with the Jest 30 runtime already in use. Development tooling only; nothing shipped in the MSI changes.

### Fixed
- `auth.session.timeout` (Settings > Authentication, "automatic logout after inactivity", 5 to 1440 minutes) was displayed but never read by the server: sessions lasted 7 days whatever it said. It now sets how long a user can stay away before signing in again (the refresh token and its cookie last that long and are renewed on every use). It also applies to sessions opened before the setting was changed, so lowering it takes effect immediately. **The default is 30 minutes** when the setting was never saved: set it to 1440 for a day. TV (Guest) screens keep their one-year session. The precision is the 15-minute lifetime of the access token.
- A deleted account could be offered a password reset and an edit, and the server answered "not found" for them. Deleted accounts now only offer "Restore", and the server says the account is deleted and must be restored first (without revealing it to a manager of another site).
- Every role was signed out each time the 15-minute access token expired when the application was reached through an address missing from `CORS_ORIGIN` (a host name, an IIS/ARR front end, an HTTPS public URL left blank at install). The token refresh and logout go through an origin check that, in production, only accepted `CORS_ORIGIN`; the refusal is a 403, which the browser reads as "session invalid". The check now also accepts same-origin requests (Fetch Metadata `Sec-Fetch-Site`), the address the request was really sent to, and `FRONTEND_URL`/`BACKEND_URL`; cross-site requests, sibling sub-domains and requests without Origin/Referer are still refused (the guard had no test; it now has). A refused origin is logged once with the setting to change.
- Users were signed out early, typically after switching tabs. When two token refreshes overlapped (two tabs, or a retry after a lost response) the second one was answered 401 and the server also deleted the refresh cookie, including the freshly rotated valid one. Such overlaps now answer 409 "refresh in progress" and leave the cookie alone; the grace window for a just-rotated token goes from 10 to 30 seconds (the browser gives up on a refresh after 10). In the browser, a refresh that fails transiently is retried twice and then reported as a 503 instead of re-throwing the original 401, which made the session query sign the user out although the session was intact.
- TV (Guest) sessions last a year, sliding: the refresh token and its cookie are renewed on every rotation (7 days for every other role).
- The new MSI properties `PgBinArg` and `BackupArg` were scheduled before an action that does not exist and would have failed the MSI build; they are now set after `CostFinalize` (verified by compiling the MSI with WiX and reading its tables).
- `BACKUP_STORAGE_PATH` had no effect: the stored `backup.path` setting always has a value (default `./backups`) and was read first, so changing the variable in `.env` changed nothing even though the Backups screen said the folder was configured through it. The variable now comes first, and the screen shows the folder the server really writes to (`GET /backup/status` returns `storagePath`).
- Saving settings no longer stacks one "Settings saved successfully" notification per saved key (up to 12 on the e-mail page and 20+ on exports): the notification has a fixed id, so a single one is shown. Same for the error notification.
- The sidebar shows the user's avatar next to the name instead of always showing initials; the avatar URL resolution is shared with the profile page.
- Account creation and administrative password reset failed about one time in three with `400 Validation failed`: the temporary password was drawn at random without guaranteeing an uppercase letter, a digit and a special character, so the server's policy rejected it. It is now generated with the Web Crypto API and always meets the policy (one shared generator for both dialogs).
- Creating a user now reports failures in the form (previously only visible in the browser console). A username held by a soft-deleted account returns an explicit "restore it" message instead of a bare conflict.

## [1.1.9] - 2026-10-19

Maintenance release for 1.1.8. No database migration. Existing `.env` files are never rewritten on upgrade.

### Added
- Temporary credentials can be emailed when an administrator creates an account or resets a password. A checkbox is offered when email sending is enabled and configured; otherwise the dialog states that email is not active and the temporary password must be handed over directly. The password is still displayed after the operation, with the delivery status (sent, failed, not active, no address).
- Credentials mail is a responsive HTML message (branded header with the application title and, when publicly reachable, the logo; credentials card; sign-in button; security notice; French and English) with a plain-text alternative.
- `GET /users/email-available` tells account managers whether credentials can be emailed (the settings endpoint is restricted to super administrators).
- Windows MSI: "offline mode" option in the configuration dialog and `TASKMASTER_OFFLINE_MODE` property. The default is unchanged (`OFFLINE_MODE=true`, no outbound update check); clearing it writes `OFFLINE_MODE=false` on a fresh install.

### Fixed
- The Windows MSI 1.1.8 (and, since the staged copy was not refreshed, likely earlier builds) shipped a stale frontend from 2 September, so the forced password-change prompt, the role-based menu and other fixes were missing from the installed application. `npm run build` now refreshes `client/` again, and `installer/build.ps1` refuses to package a `client/` that differs from `frontend/dist`.
- Todo list page redirected non-administrators to the board because it read the add-on flag from the super-administrator-only settings endpoint; it now uses the public allowlist like the menu.
- Update status no longer reads "Up to date" when no check could be performed; it shows "Unknown".
- Backups on Windows: `pg_dump`/`pg_restore` are located automatically under `%ProgramFiles%\PostgreSQL` when `PG_BIN_PATH` is empty (the MSI never set it), and archive extraction always uses the system `tar.exe` so a GNU `tar` earlier in `PATH` cannot misread `C:\` paths.

### Verification
- Backend: 614 passing tests (the five backup round-trip failures of the previous working tree are fixed); frontend: 114 passing tests; lint clean.
- Browser (Playwright) scenarios and the MSI installation screen change were not re-run for this release; validate the configuration dialog and a credentials email on the Windows candidate before deployment.

## [1.1.8] - 2026-10-17

Bugfix release for 1.1.7. No database migration or configuration change.

### Fixed
- Administrative password resets and completed logins invalidate cached sessions so the forced password-change prompt reflects the current account state.
- Legacy cached sessions without the renewal flag are rebuilt; session refresh on window focus preserves authenticated screens during transient network failures.
- Password changes remain available before required passkey enrollment; the current password is still verified by the server.
- The `Quality and regression checks` CI workflow is valid again: `TASKMASTER_DATA_DIR` for the Windows backup job is set at step level, where the `runner` context is available.

### Verification
- Backend: 594 passing tests; frontend: 114 passing tests; operational board, profile, passkeys, password renewal and navigation: 25 passing browser scenarios.
- Windows MSI built on Windows Server 2019 x64 with the installer build script (typecheck and tests included).

## [1.1.7] - 2026-10-16

### Added
- Optional execution checklists, private photo evidence, and corrective actions tied to task occurrences.
- Saved board views scoped to the browser, account and site, plus compact board density.
- Corrective action search, assignee/overdue filters, and server pagination.
- Self-service display-name updates and the actual MFA state in the profile.
- Windows MSI public-URL input and a non-destructive installation verification script.
- Interactive local PostgreSQL reset utility for Windows administration, with explicit confirmation and optional backup; execution remains a manual administrative operation.
- Regression workflows for Windows backups, browser access, PostgreSQL execution, legacy migration and native backup/restore; manual Windows MSI candidate build.

### Security
- Password changes require the current password and reject reuse of that password; the client displays the shared password requirements.
- Accounts marked for password renewal are prompted before passkey onboarding and normal application use.
- Execution evidence stays private and scoped to the task, occurrence, user and site; corrective action filters retain server-side access checks.
- The Windows service wrapper download is checked against a pinned SHA-256 instead of an optional placeholder.
- Dependency audit: `npm audit --omit=dev` reports 0 vulnerabilities. Upgraded `nodemailer` to 10.1.2 and NestJS core packages to 11.2.7; pinned patched `proxy-addr`, `shell-quote`, `handlebars`, `undici`, `@grpc/grpc-js`, `fast-uri`, `multer`, `brace-expansion`, `js-yaml`, `moment`, `source-map-js` and `fast-copy`. The only remaining advisory (`braces`, GHSA-vfj7-8cjw-p6xm) affects development tooling only and has no patched release yet.

### Fixed
- Windows service backups resolve PostgreSQL tools and data paths explicitly, await closed file handles and publish completed archives atomically.
- Manual backup success is displayed only after the background job finishes; full backups include procedures and private evidence.
- Restore rejects archives with a missing or empty database dump before copying application artifacts.
- Passkeys derive the RP domain from the configured public frontend URL unless a compatible explicit RP ID is provided.
- Application branding uses only public settings and resets cleared cached values; administration navigation matches server access rules.
- Existing configuration and the public shortcut URL are preserved on installer upgrades.

### Deployment
- Apply the additive `20261016000000_task_execution` migration after a verified backup. Existing tasks default to an empty checklist.
- Existing installations must configure `FRONTEND_URL` with their own public HTTPS origin. Remove or correct an incompatible `RP_ID=localhost`, then restart the service; upgrades preserve the existing `.env`.
- Windows MSI build/installation, actual service-account backup/restore and browser passkey acceptance will be validated separately on a Windows machine before production deployment; see `docs/windows-release-checklist.md`.

### Verification
- Backend: 590 passing tests; frontend: 111 passing tests; operational board, profile, passkeys and navigation: 23 passing browser scenarios.
- Isolated PostgreSQL: 6 execution/access tests and 3 legacy-migration/native dump-and-restore tests passed. The upgrade scenario uses the installer’s `prisma migrate deploy` command and verifies preserved data and restored artifacts.
- Typecheck, lint and production application build passed. Existing frontend bundle-size and mixed-import warnings remain.
- Windows scripts and workflow syntax checked locally; no MSI build or Windows acceptance result is claimed from the Linux development environment.

## [1.1.6] - 2026-09-28

### Security
- Resolved the 12 vulnerable dependencies reported by the September 28 npm audit (5 high, 6 moderate, 1 low) using targeted updates within the existing major versions.
- Updated Multer to `2.3.0`, SimpleWebAuthn server to `13.3.3`, Nodemailer to `9.1.1`, and Vitest/coverage to `4.1.11`.
- Updated transitive dependencies and root overrides for `@humanfs/node`, `@xmldom/xmldom`, `fast-uri`, `js-yaml`, and `qs`; regenerated the workspace lockfile.

### Fixed
- Installer upgrades now reuse the existing configuration: `orchestrate-install.ps1` detects a previous install via its `.env` and keeps the real `DATABASE_URL`, `REDIS_URL` and `PORT` instead of rebuilding them from the MSI defaults (which previously pointed `prisma migrate deploy` at the wrong database). The PostgreSQL role/database creation step is skipped on upgrade.
- The MSI wizard skips `TaskmasterConfigDlg` on upgrade (`WIX_UPGRADE_DETECTED`).
- Start Menu shortcut: WiX's `CreateShortcuts` stalled for ~60 s and never wrote `Taskmaster.lnk` for an `http://` target. The installer now writes a plain `Taskmaster.url` itself (with the resolved port), and a new `CleanupStartMenuFolder` action removes it on uninstall so the folder is deleted.
- Shortcut component key path moved from `HKCU` to `HKMU` to match the per-machine install scope.

### Verification
- Clean workspace installation from the lockfile and Prisma client generation: pass.
- Full and production-only npm audits: `0 vulnerabilities`; dependency tree: valid.
- Tests: backend `516/516`, frontend `93/93`; real Multer upload and file-size limit smoke checks: pass.
- Lint: `0 warnings`, `0 errors`; typecheck and production build: pass (existing Vite bundle-size and dynamic-import warnings remain).

## [1.1.5] - 2026-09-02

### Security
- Updated direct and transitive npm dependencies across the root, backend, and frontend workspaces; all production and development audits now report `0 vulnerabilities`.
- Upgraded security-sensitive packages including Axios, FormData, Multer, Nodemailer, ProtobufJS, React Router, Undici, and WebSocket dependencies to patched releases.

### Changed
- Cleared the existing lint backlog across the backend and frontend without disabling the underlying rules; both workspaces now lint with `0 warnings` and `0 errors`.
- Updated frontend WebAuthn calls for the SimpleWebAuthn v13 API and tightened types across authentication, settings, schedules, tasks, and shared API code.
- Updated Puppeteer integration for the current ESM-compatible release while preserving lazy loading of the analytics PDF renderer.

### Fixed
- Reworked file upload type detection behind an injectable ESM loader, fixing the seven Jest failures caused by `file-type` without changing production magic-byte validation.
- Updated affected tests and mocks for current dependency APIs; the complete backend and frontend test suites now pass.

### Verification
- NPM audit: `0 vulnerabilities`.
- Lint: `0 warnings`, `0 errors`.
- Typecheck and production build: pass.
- Tests: backend `516/516`; frontend `93/93`.
- Production `file-type` loader smoke test: pass.

## [1.1.4] - 2026-08-04

### Fixed
- Setup wizard admin password validation now matches the backend policy (12+ characters, uppercase, lowercase, number, special character) instead of the previous 8-character client-side check, which caused spurious `400 Validation failed` / follow-up `429 Too Many Requests` on first-run setup.

## [1.1.3] - 2026-06-11

### Changed
- Migrated frontend build to **Vite 8** (Rolldown bundler) — faster builds (~1.1s) and better chunk splitting via `rolldownOptions.output.codeSplitting.groups`.
- Bumped frontend dependencies: Radix UI components, Zod 4.4.3, date-fns 4.4.0, date-holidays 3.30.2, NestJS patch group, nodemailer types.

## [1.1.2] - 2026-06-05

### Security
- Fixed **all workspace npm vulnerabilities** (`npm audit --workspaces` and `--omit=dev` now return `0 vulnerabilities`).
- Upgraded vulnerable transitive/runtime dependencies via workspace audit fix:
  - `react-router` / `react-router-dom` to patched `7.17.0` line
  - `protobufjs` to patched `7.6.2`
  - `qs` to patched `6.15.2`
  - `brace-expansion` to patched `5.0.6`
- Added root [SECURITY.md](SECURITY.md) policy and kept backend disclosure guidance in `backend/SECURITY.md`.

### Changed
- Hardened auth/user DTO validation limits to reduce payload abuse surface (`MaxLength` / `ArrayMaxSize` on login, password, API key, passkey and user reset/create DTOs).
- Improved audit fail-safe logging in backend audit service using structured Nest logger output (`[AUDIT_LOG_FAILED] ...`).
- Added auth rate-limit IP allowlist support (`AUTH_LOCKOUT_IP_WHITELIST`) while keeping username-based lockout active.
- Added request timeout handling in frontend HTTP client (`AbortSignal.timeout`) with clean timeout error mapping.
- Added frontend nginx security headers including HSTS, COOP/CORP, Referrer-Policy, nosniff and CSP in Report-Only mode.
- Added frontend lint guard to prevent `_blank` links without `rel`.

### Fixed
- Removed unsafe default fallback credentials from gate/smoke scripts:
  - `backend/seed-gate-user.ts`
  - `scripts/auth-release-gate.ts`
- Moved legacy admin/debug scripts under `backend/scripts/admin/` and added explicit confirmation guards on destructive flows.
- Reworked `scripts/update.sh` to use safe env loading and valid compose-file fallback logic (without `docker-compose.prod.yml`).
- Stopped tracking backend audit/lint/build artifacts and enforced ignores for those outputs.

### Verification
- Typecheck: backend and frontend pass.
- Build: production build passes.
- Tests: no regression vs baseline (existing known failures unchanged: backend ESM `file-type` test harness issue, one frontend auth-settings spec).

## [1.0.2] - 2026-04-05

### Security
- Fixed **28 npm audit vulnerabilities** (1 critical, 19 high, 7 moderate, 1 low)
  - `lodash` upgraded to `4.18.1` (prototype pollution — CVE)
  - `path-to-regexp` overridden to `^8.4.0` (ReDoS)
  - `picomatch` overridden to `^4.0.4` (ReDoS)
  - `flatted` overridden to `^3.4.2`
  - `nodemailer` upgraded to `^8.0.4` in backend

### Fixed
- **13 pre-existing test failures** resolved across the backend test suite:
  - `file-validation.pipe.spec.ts` — virtual mock for ESM-only `file-type` module
  - `notifications.controller.spec.ts` — added missing `JwtAuthGuard` / `RolesGuard` overrides
  - `delegations.controller.spec.ts` — added missing `JwtAuthGuard` / `RolesGuard` overrides
  - `schedule.rbac.spec.ts` — fixed Reflector mock to distinguish `PERMISSIONS_KEY` vs `ROLES_KEY`
  - `tasks.service.spec.ts` — fixed 31-day-ago date calculation (exact ms + `Date.now` mock)
  - `groups.service.spec.ts` — added missing `site.findFirst` to Prisma mock
- **Backend lint** — removed unnecessary escape in `export.service.ts`; fixed relative import path in `roles.guard.ts`
- **Frontend lint** — fixed React hooks violations:
  - `use-version-status.ts` — replaced ref-during-render with `useState` + `useEffect`
  - `login-page.tsx` — moved URL param extraction to `useMemo`, initialise `username` state at declaration to avoid `setState` inside effect
  - `general-settings-page.tsx` — removed synchronous `setState` from FileReader effects
  - `group-members-sheet.tsx` — moved `useMemo` hooks before early-return guard clause

### Changed
- **TypeScript** — added `"ignoreDeprecations": "5.0"` to backend `tsconfig.json` to suppress `moduleResolution: "node"` and `baseUrl` deprecation warnings (migration to `Node16` is blocked by NestJS `emitDecoratorMetadata` + `isolatedModules`)

## [1.0.1] - 2026-03-29

- Fix readme

## [1.0.0] - 2026-03-28

- Initial release: comprehensive security enhancements and architectural improvements
- SVG XSS prevention via magic-byte file upload validation
