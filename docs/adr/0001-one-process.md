# 0001. One process serves the API and the web application

**Status:** accepted.

**Context.** Taskmaster is installed by people who run one server: a Docker host or a Windows machine.

**Decision.** The build copies the web application into `client/`, and the NestJS process serves it next to the API. The Docker image and the Windows MSI ship one application process.

**Consequences.** One address to configure and one version at a time. Static files and API share the process: assets are cached by the browser, the API is not.
