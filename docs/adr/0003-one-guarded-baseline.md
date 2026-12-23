# 0003. Migrations are folded into one guarded baseline

**Status:** accepted.

**Context.** Installations are upgraded from any earlier version, and only ever with `prisma migrate deploy`.

**Decision.** Before a release, the migrations are folded by `backend/scripts/squash-migrations.js` into one file whose blocks run only if the database has not had them. The originals stay in `prisma/migrations-archive`.

**Consequences.** A published baseline is never edited. A schema change is always a new migration folder. The upgrade test (`npm -w backend run test:upgrade:postgres`) checks a fold before it ships.
