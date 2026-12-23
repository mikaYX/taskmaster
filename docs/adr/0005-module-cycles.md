# 0005. The cycles between settings, e-mail and sign-in are kept

**Status:** accepted.

**Context.** `SettingsModule`, `EmailModule` and `AuthModule` depend on each other: the settings screens send test messages and manage sign-in, and both read the settings.

**Decision.** The cycles are resolved with `forwardRef` and left as they are: untying them would reorganise three modules without changing what the application does.

**Consequences.** Load order matters in tests: import the application (`test/helpers/e2e-app`) before a service of these modules, otherwise Nest reports a circular dependency. A new dependency between these modules deserves a second look.
