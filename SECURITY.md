# Security policy

TokenYard handles API keys in transit and sees every prompt an agent sends, so security
reports get priority.

## Reporting a vulnerability

Please report privately through GitHub: open the repository's **Security** tab and choose
**Report a vulnerability**. Do not open a public issue.

Include what you found, how to reproduce it, and what an attacker could do with it. You will
get an answer within a week, and a fix or a plan within 30 days for confirmed issues. Reporters
are credited in the release notes unless they ask not to be.

## What counts

Examples of what we want to hear about:

- an API key or prompt content written to disk, a log, or anywhere other than the provider
- the gateway reachable from another machine with the default settings
- a request forwarded somewhere other than the configured upstream
- prompt content sent to the decider beyond what [docs/privacy.md](docs/privacy.md) describes
- a way to make the gateway alter a request it should have passed through unchanged

## Supported versions

Only the latest release gets security fixes before v1.0. After v1.0, the latest minor
release of the current major version is supported.
