# Releasing

How to keep the daemon images current and put out a release. Work through
the steps in order. Each release follows the same steps.

## When to do it

- When LND, Bitcoin Core, Eclair or the Loop server has a new release
- When `lightning` or another dependency has a new version
- About once a month otherwise, to check what has moved

## 1. Check what is out of date

```shell
npm run check-versions
```

This checks, and prints a report of:

- Each default image against the newest tag of its Docker Hub repo. Only
  final releases with both `amd64` and `arm64` images count, so the image
  runs on Linux CI and on Apple Silicon Macs. A newer tag missing one of
  them is listed on its own
- Each daemon's latest GitHub release, which shows a release that has no
  image yet, like an Eclair release before Polar builds it
- Dependencies with newer versions, and known vulnerabilities
- That the package version is the same in `package.json`,
  `package-lock.json` and the CHANGELOG

It exits with an error when an image or dependency should be updated, a
vulnerability is known, or the package version does not match. A daemon
release without an image yet is listed, but does not fail the check.

It needs Docker Hub and the GitHub API. It makes 4 GitHub requests, well
under the 60 an hour GitHub allows without signing in.

Each default image is set in one file. An env var overrides it for a run,
which is how to try a new version before changing the default.

| Daemon          | File                      | Key                         |
| --------------- | ------------------------- | --------------------------- |
| LND             | `lnd/constants.json`      | `dockerLndImage`            |
| Bitcoin Core    | `bitcoind/constants.json` | `dockerBitcoindImage`       |
| Eclair          | `eclair/constants.json`   | `dockerEclairImage`         |
| Eclair bitcoind | `eclair/constants.json`   | `dockerEclairBitcoindImage` |
| Loop server     | `loop/constants.json`     | `dockerLoopServerImage`     |

| Daemon          | Override env var                 |
| --------------- | -------------------------------- |
| LND             | `DOCKER_LND_VERSION`             |
| Bitcoin Core    | `DOCKER_BITCOIND_VERSION`        |
| Eclair          | `DOCKER_ECLAIR_VERSION`          |
| Eclair bitcoind | `DOCKER_ECLAIR_BITCOIND_VERSION` |
| Loop server     | `DOCKER_LOOP_SERVER_VERSION`     |

An override is a tag of the same image repo as the default, like `32.1`.

## 2. Read the release notes

Before moving a default, read the daemon's release notes for these:

- LND: database migrations, removed or renamed RPC fields, changed defaults
  that tests rely on (fees, channel limits, gossip timing)
- Bitcoin Core: deprecated or removed RPC fields and config options. For
  example 32 removed `startingheight` from `getpeerinfo`, which the Loop
  server chain check used to read. Search the code for any field the notes
  name: `grep -rn "<field>" bitcoinrpc loop cluster`
- Eclair: the Bitcoin Core version it requires. Move
  `dockerEclairBitcoindImage` with it when that changes
- Loop server: the LND and Bitcoin Core versions it works with

## 3. Try the new version, then change the default

Try it first with the override, without changing any file:

```shell
DOCKER_LND_VERSION="<new tag>" npm run integration-tests
```

When that passes, change the tag in the `constants.json` file.

Nothing else needs changing by hand:

- Cluster templates are made fresh for each test run
- The LND or Bitcoin Core version is part of the template key
- The lowscrypt LND image is built again on first use for a new LND version.
  Old builds stay in Docker. Remove them when you like with:

```shell
docker images "ln-docker-daemons/lnd-lowscrypt"
docker rmi ln-docker-daemons/lnd-lowscrypt:<old tag>
```

## 4. Update dependencies

For each dependency the check lists:

```shell
npm install <package>@<version>
```

`lightning` is the main one to keep current.

## 5. Test

Run all of these on your own machine with Docker running:

```shell
npm ci
npm test
npm run integration-tests
LN_DOCKER_DAEMONS_LOWSCRYPT=1 npm run integration-tests
```

- `npm test` must pass with 100% coverage
- Run the lowscrypt line twice. The first run builds the image, which takes
  a few minutes. The second shows the cached image in use
- After the runs, `docker ps -a` and `docker network ls` should show nothing
  left from the tests

Then run the ln-service integration tests against this working copy, 3 files
at a time, since ln-service is the main user of this package.

## 6. Bump the version

Change the version in `package.json` and in both root `version` fields of
`package-lock.json` (the top one and the one under `packages[""]`).

- Minor version (9.1.0 to 9.2.0): new options or methods, or a new default
  daemon version
- Patch version (9.1.0 to 9.1.1): fixes only
- Major version: only when a documented argument, return value or behavior
  is changed or removed

## 7. Write the CHANGELOG

Add a heading for the new version at the top of `CHANGELOG.md`. Follow
CONTRIBUTING.md, and use these bullet forms:

```
- Change default LND version to v0.21.8-beta
- Change default Bitcoin Core version to 32.1
- `methodName`: Add `argument_name` to ...
- Update `lightning` dependency to 14.2.0
```

Leave out bug fixes and validation changes. When a bullet wraps, indent the
2nd and later lines by 4 spaces.

## 8. Commit and publish

- Run `npm run check-versions` again. It should end with `Up to date`,
  or list only an image you chose to leave as it is. Its package version
  section confirms the version bump and CHANGELOG heading
- Check `git status` for new files. New files are easy to miss
- Commit everything with `git add .`
- Run `npm pack --dry-run` and check the version and file list. Tests and
  this file are not published
- Publish with `npm publish`
