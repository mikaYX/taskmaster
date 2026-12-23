# `backend/scripts/admin/`

One-off tools for debugging, support and maintenance. **The application does not use them**: no `package.json` script, Dockerfile, entrypoint or CI workflow refers to them. They live here so that a destructive script is not run by mistake from the root, and so their purpose is written down.

| File | Type | Purpose |
| --- | --- | --- |
| `clear.ts` | Destructive | Deletes the `auth.azureAd.*` and `auth.google.*` settings. Requires `CONFIRM_CLEAR=yes`. |
| `reset_password.js` | Destructive | Resets the password of the `admin` user. Requires `CONFIRM_RESET=yes` and `ADMIN_NEW_PASSWORD`. |

From the repository root:

```bash
CONFIRM_RESET=yes ADMIN_NEW_PASSWORD='…' node backend/scripts/admin/reset_password.js
CONFIRM_CLEAR=yes npx ts-node -T backend/scripts/admin/clear.ts
```

For most operations, prefer the administration screens or `npx prisma studio`.
