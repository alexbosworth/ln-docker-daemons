const {equal} = require('node:assert').strict;
const {join} = require('node:path');
const {spawn} = require('node:child_process');
const test = require('node:test');

const preload = join(__dirname, 'preload_fakes.js');
const versions = join(__dirname, '..', '..', 'versions');

const script = join(versions, 'run_check_versions.js');

// Run the script with fake npm and APIs, then note how it went
const run = scenario => new Promise(resolve => {
  const output = {stderr: '', stdout: ''};

  const child = spawn(process.execPath, ['--require', preload, script], {
    env: {...process.env, LN_DOCKER_DAEMONS_FAKE_VERSIONS: scenario},
  });

  child.stderr.on('data', data => output.stderr += data);
  child.stdout.on('data', data => output.stdout += data);

  child.once('close', code => resolve({code, ...output}));
});

test('Nothing to update exits without an error', async () => {
  const {code, stdout} = await run('current');

  equal(code, 0);

  return equal(stdout.trim().split('\n').pop(), 'Up to date');
});

test('Something to update exits with an error', async () => {
  const {code, stdout} = await run('outdated');

  equal(code, 1);

  equal(stdout.includes('lightning 14.2.0 -> 14.3.0'), true);

  return equal(stdout.trim().split('\n').pop(), 'Something needs updating');
});

test('A check that fails exits with an error', async () => {
  const {code, stderr} = await run('fails');

  equal(code, 1);

  return equal(stderr.includes('FailedToConnectToGetJson'), true);
});
