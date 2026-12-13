const {deepEqual} = require('node:assert').strict;
const {rejects} = require('node:assert').strict;
const test = require('node:test');

const checkNpm = require('./../../versions/check_npm');
const fakeNpm = require('./fake_npm');

// Answer with what npm prints for each command
const printing = output => (list, cbk) => cbk(null, output[list[0]]);

const audited = JSON.stringify({metadata: {vulnerabilities: {total: 0}}});

const tests = [
  {
    args: {},
    description: 'An npm runner is expected',
    error: [400, 'ExpectedNpmRunnerToCheckDependencies'],
  },
  {
    args: {npm: printing({audit: audited, outdated: 'npm error'})},
    description: 'Output that is not JSON is an error',
    error: [503, 'ExpectedJsonOutputFromNpm'],
  },
  {
    args: {npm: (list, cbk) => cbk(new Error('Failed'), '')},
    description: 'An audit that could not run is an error',
    error: [503, 'ExpectedVulnerabilityCountsFromNpmAudit'],
  },
  {
    args: {npm: printing({audit: '{"metadata":{}}', outdated: '{}'})},
    description: 'An audit without counts is an error',
    error: [503, 'ExpectedVulnerabilityCountsFromNpmAudit'],
  },
];

tests.forEach(({args, description, error}) => {
  return test(description, async () => rejects(checkNpm(args), error));
});

test('Nothing to update is an empty list', async () => {
  const {npm} = fakeNpm({});

  const got = await checkNpm({npm});

  return deepEqual(got, {dependencies: [], vulnerabilities: 0});
});

test('Nothing printed for outdated is an empty list', async () => {
  const npm = printing({audit: audited, outdated: '\n'});

  const got = await checkNpm({npm});

  return deepEqual(got, {dependencies: [], vulnerabilities: 0});
});

test('Newer versions and vulnerabilities are listed', async () => {
  const {npm} = fakeNpm({
    outdated: {
      lightning: {current: '14.2.0', latest: '14.3.0', wanted: '14.2.0'},
      async: {current: '3.2.6', latest: '3.2.7', wanted: '3.2.6'},
    },
    vulnerabilities: 2,
  });

  const got = await checkNpm({npm});

  return deepEqual(got, {
    dependencies: [
      {current: '3.2.6', dependency: 'async', latest: '3.2.7'},
      {current: '14.2.0', dependency: 'lightning', latest: '14.3.0'},
    ],
    vulnerabilities: 2,
  });
});
