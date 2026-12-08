# Changesets

Each pull request that changes a published package (`tokenyard`, `@tokenyard/gateway`,
`@tokenyard/decider`) adds a changeset: run `pnpm changeset`, pick the packages and the kind of
change, and describe it for users. The three packages are always released together with the
same version.

When changesets reach `main`, the release workflow opens a "release packages" pull request that
bumps the versions and writes the changelogs. Merging that pull request publishes to npm.
