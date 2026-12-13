const {deepEqual} = require('node:assert').strict;
const {join} = require('node:path');
const {mkdtempSync} = require('node:fs');
const {rejects} = require('node:assert').strict;
const {rmSync} = require('node:fs');
const test = require('node:test');
const {tmpdir} = require('node:os');
const {writeFileSync} = require('node:fs');

const {both} = require('./fake_apis');
const checkVersions = require('./../../versions/check_versions');
const fakeApis = require('./fake_apis');
const fakeNpm = require('./fake_npm');
const {version} = require('./../../package');

const directory = join(__dirname, '..', '..');

// Check with fakes, then sum up what was found
const check = async args => {
  const report = await checkVersions({
    directory: args.directory || directory,
    fetch: fakeApis(args.apis || {}).fetch,
    npm: fakeNpm(args.npm || {}).npm,
  });

  return {
    behind: report.images.filter(n => n.is_behind).map(n => n.daemon),
    dependencies: report.dependencies.map(n => n.dependency),
    is_up_to_date: report.is_up_to_date,
    release: report.release,
    vulnerabilities: report.vulnerabilities,
  };
};

const release = {
  version,
  has_changelog_heading: true,
  is_consistent: true,
  lock_package_version: version,
  lock_version: version,
};

const tests = [
  {
    args: {},
    description: 'Everything is up to date',
    expected: {
      release,
      behind: [],
      dependencies: [],
      is_up_to_date: true,
      vulnerabilities: 0,
    },
  },
  {
    args: {
      apis: {
        tags: {
          'lightninglabs/lnd': [
            {images: both, name: 'v0.99.0-beta'},
          ],
        },
      },
    },
    description: 'An image with a newer tag needs updating',
    expected: {
      release,
      behind: ['LND'],
      dependencies: [],
      is_up_to_date: false,
      vulnerabilities: 0,
    },
  },
  {
    args: {
      npm: {outdated: {lightning: {current: '14.2.0', latest: '14.3.0'}}},
    },
    description: 'A dependency with a newer version needs updating',
    expected: {
      release,
      behind: [],
      dependencies: ['lightning'],
      is_up_to_date: false,
      vulnerabilities: 0,
    },
  },
  {
    args: {npm: {vulnerabilities: 1}},
    description: 'A known vulnerability needs fixing',
    expected: {
      release,
      behind: [],
      dependencies: [],
      is_up_to_date: false,
      vulnerabilities: 1,
    },
  },
];

tests.forEach(({args, description, expected}) => {
  return test(description, async () => deepEqual(await check(args), expected));
});

const releases = [
  {
    changelog: '## 1.0.0',
    description: 'A version missing from the lockfile needs fixing',
    expected: {is_consistent: false, is_up_to_date: false},
    lock: '0.9.0',
  },
  {
    changelog: '## 0.9.0',
    description: 'A version missing from the CHANGELOG needs fixing',
    expected: {is_consistent: true, is_up_to_date: false},
    lock: '1.0.0',
  },
];

releases.forEach(({changelog, description, expected, lock}) => {
  return test(description, async t => {
    const temp = mkdtempSync(join(tmpdir(), 'check-versions-test-'));

    t.after(() => rmSync(temp, {force: true, recursive: true}));

    writeFileSync(join(temp, 'CHANGELOG.md'), `# Versions\n\n${changelog}\n`);
    writeFileSync(join(temp, 'package.json'), '{"version": "1.0.0"}');

    writeFileSync(join(temp, 'package-lock.json'), JSON.stringify({
      packages: {'': {version: '1.0.0'}},
      version: lock,
    }));

    const got = await check({directory: temp});

    return deepEqual({
      is_consistent: got.release.is_consistent,
      is_up_to_date: got.is_up_to_date,
    },
    expected);
  });
});

test('Package files that cannot be read are an error', async () => {
  return rejects(check({directory: join(directory, 'missing')}), [
    503,
    'FailedToReadPackageVersionFiles',
  ]);
});

test('A failure to reach Docker Hub is an error', async () => {
  return rejects(checkVersions({
    directory,
    fetch: async () => { throw new Error('Refused'); },
    npm: fakeNpm({}).npm,
  }),
  [503, 'FailedToConnectToGetJson']);
});

test('A failure to run npm is an error', async () => {
  return rejects(checkVersions({
    directory,
    fetch: fakeApis({}).fetch,
    npm: (list, cbk) => cbk(new Error('NotFound'), ''),
  }),
  [503, 'ExpectedVulnerabilityCountsFromNpmAudit']);
});
