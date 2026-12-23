# 0002. Redis commands must also run on Garnet

**Status:** accepted.

**Context.** The Windows installer embeds Garnet as the cache, so that nobody has to install Redis there. Garnet has no Streams.

**Decision.** No library that needs Streams (BullMQ was removed for this). Scheduled jobs run in the application, guarded by a lock in the cache.

**Consequences.** A new Redis command, or a new form of one, gets a case in `backend/test/redis-compat.redis-spec.ts`, which runs against Redis and Garnet.
