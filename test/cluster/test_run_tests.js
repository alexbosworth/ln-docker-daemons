const {basename} = require('node:path');
const {deepEqual} = require('node:assert').strict;
const {existsSync} = require('node:fs');
const {join} = require('node:path');
const {mkdirSync} = require('node:fs');
const {mkdtempSync} = require('node:fs');
const {readdirSync} = require('node:fs');
const {readFileSync} = require('node:fs');
const {rmSync} = require('node:fs');
const {spawn} = require('node:child_process');
const {statSync} = require('node:fs');
const test = require('node:test');
const {tmpdir} = require('node:os');
const {writeFileSync} = require('node:fs');

const {createNetwork} = require('./../../docker');
const {dockerBitcoindImage} = require('./../../bitcoind/constants');
const fakeDocker = require('./../docker/fake_docker');
const {runVariable} = require('./../../docker/constants');

const docker = join(__dirname, '..', '..', 'docker');
const interruptedExitCode = 130;
const isDirectory = path => existsSync(path) && statSync(path).isDirectory();
const pollMs = 20;
const script = join(__dirname, '..', '..', 'cluster', 'run_tests.js');
const terminatedExitCode = 143;
const variable = 'LN_DOCKER_DAEMONS_TEMPLATES';

// Tests use the default image version, whatever is set for the shell
delete process.env.DOCKER_BITCOIND_VERSION;

// Test files the runner is pointed at, which talk back through a marker file
const files = {
  // Put a file where the templates directory was, so it cannot be removed
  breaks_clean_up: `
    const {dirname} = require('node:path');
    const fs = require('node:fs');

    require('node:test')('Templates are taken away', () => {
      const parent = dirname(process.env.LN_DOCKER_DAEMONS_TEMPLATES);

      fs.renameSync(parent, parent + '-moved');
      fs.writeFileSync(parent, '');
    });`,
  fails: `require('node:test')('Fails', () => {
    throw new Error('Failing');
  });`,
  // Note where the templates are, which the runner prepared
  passes: `require('node:test')('Passes', () => {
    const templates = process.env.LN_DOCKER_DAEMONS_TEMPLATES;

    require('node:fs').writeFileSync(process.env.TEST_MARKER, templates);
  });`,
  // Start making a container, then wait to be interrupted
  makes_container: `
    const {spawnDockerImage} = require(${JSON.stringify(docker)});

    require('node:test')('Makes a container', async () => {
      const args = {arguments: [], image: 'image', ports: {}};

      spawnDockerImage(args).catch(() => {});

      await new Promise(resolve => setTimeout(resolve, 5000));
    });`,
  // Start making a container, then exit right away when stopped
  exits_while_making: `
    const {spawnDockerImage} = require(${JSON.stringify(docker)});

    process.once('SIGTERM', () => process.exit(1));

    require('node:test')('Makes a container', async () => {
      const args = {arguments: [], image: 'image', ports: {}};

      spawnDockerImage(args).catch(() => {});

      await new Promise(resolve => setTimeout(resolve, 5000));
    });`,
  // Make a Docker network of the run while stopping, then exit
  stops_slowly: `
    const {createNetwork} = require(${JSON.stringify(docker)});

    process.once('SIGTERM', () => {
      setTimeout(() => createNetwork({}).then(() => process.exit(1)), 200);
    });

    require('node:test')('Waits', async () => {
      require('node:fs').writeFileSync(process.env.TEST_MARKER, 'running');

      await new Promise(resolve => setTimeout(resolve, 5000));
    });`,
  // Note that the test is running, then wait to be interrupted
  waits: `require('node:test')('Waits', async () => {
    require('node:fs').writeFileSync(process.env.TEST_MARKER, 'running');

    await new Promise(resolve => setTimeout(resolve, 3000));
  });`,
};

// Run the runner on one test file, describing how it went
const runTests = args => new Promise(resolve => {
  const directory = mkdtempSync(join(tmpdir(), 'run-tests-'));
  const marker = join(directory, 'marker');

  const file = join(directory, `${args.file}.js`);

  // Templates are made in their own directory, which a test may take away
  const templates = join(directory, 'templates');

  writeFileSync(file, files[args.file]);

  mkdirSync(templates);

  // The runner is not itself a test of the test runner running this file
  const env = {...process.env};

  delete env.NODE_TEST_CONTEXT;

  // A pattern that matches nothing can be given in place of the test file
  const patterns = !args.is_unmatched ? [file] : [join(directory, 'none-*')];

  const command = [script, ...args.options, ...patterns];

  const child = spawn(process.execPath, command, {
    env: {
      ...env,
      LN_DOCKER_DAEMONS_CLUSTERS: args.specs,
      TEST_MARKER: marker,
      TMPDIR: templates,
      ...args.env,
    },
    stdio: 'ignore',
  });

  // Interrupt the run once the test is running
  const interrupting = !args.is_interrupted ? null : setInterval(() => {
    // Interrupt once the test is running, or once the run is ready for it
    if (!!args.is_ready ? args.is_ready() : existsSync(marker)) {
      clearInterval(interrupting);

      child.kill(args.signal || 'SIGINT');
    }
  },
  pollMs);

  return child.once('exit', code => {
    const prepared = existsSync(marker) ? readFileSync(marker, 'utf8') : '';

    const isLeft = !!prepared && prepared.startsWith(templates) &&
      existsSync(prepared);

    // A templates directory left behind by a run that did not clean up
    const isLeftover = isDirectory(templates) &&
      !!readdirSync(templates).length;

    rmSync(directory, {force: true, recursive: true});
    rmSync(`${templates}-moved`, {force: true, recursive: true});

    return resolve({code, is_left: isLeft || isLeftover});
  });
});

const tests = [
  {
    args: {file: 'passes', options: ['--concurrency=1'], specs: '[]'},
    description: 'Tests run with templates that are removed afterwards',
    expected: {code: 0, is_left: false},
  },
  {
    args: {file: 'fails', options: [], specs: undefined},
    description: 'A failing test fails the run',
    expected: {code: 1, is_left: false},
  },
  {
    args: {file: 'passes', options: [], specs: '['},
    description: 'Cluster specs that are not JSON fail the run',
    expected: {code: 1, is_left: false},
  },
  {
    args: {file: 'passes', options: [], specs: '[{"capacity": 1.5}]'},
    description: 'Cluster specs that cannot be prepared fail the run',
    expected: {code: 1, is_left: false},
  },
  {
    args: {file: 'fails', options: ['--concurrency=nope'], specs: '[]'},
    description: 'A concurrency that is not a number fails the run',
    expected: {code: 1, is_left: false},
  },
  {
    args: {file: 'fails', options: ['--concurrency=0'], specs: '[]'},
    description: 'A concurrency is expected to be positive',
    expected: {code: 1, is_left: false},
  },
  {
    args: {file: 'passes', is_unmatched: true, options: [], specs: '[]'},
    description: 'Patterns that match no test files fail the run',
    expected: {code: 1, is_left: false},
  },
  {
    args: {file: 'breaks_clean_up', options: [], specs: '[]'},
    description: 'Templates that cannot be removed fail the run',
    expected: {code: 1, is_left: false},
  },
  {
    args: {file: 'waits', is_interrupted: true, options: [], specs: '[]'},
    description: 'Templates are removed when the run is interrupted',
    expected: {code: interruptedExitCode, is_left: false},
  },
];

tests.forEach(({args, description, expected}) => {
  return test(description, async t => {
    // The runner removes Docker objects of the run from this fake Docker
    const fake = await fakeDocker({});

    t.after(fake.kill);

    return deepEqual(await runTests(args), expected);
  });
});

test('A runner asked for fast unlocking wallets builds the LND', async t => {
  // The build fails, so no template nodes are needed to run
  const fake = await fakeDocker({fail: {build: 'request'}});

  t.after(fake.kill);

  const res = await runTests({
    env: {LN_DOCKER_DAEMONS_LOWSCRYPT: '1'},
    file: 'passes',
    options: [],
    specs: '[{}]',
  });

  return deepEqual({
    code: res.code,
    is_built: fake.requests.includes('POST /build'),
    is_left: res.is_left,
    networks: fake.networks.length,
  },
  {code: 1, is_built: true, is_left: false, networks: 0});
});

test('A runner inside a prepared run leaves that run alone', async t => {
  const fake = await fakeDocker({});
  const outer = mkdtempSync(join(tmpdir(), 'ln-docker-daemons-'));

  t.after(async () => {
    delete process.env[runVariable];

    rmSync(outer, {recursive: true});

    return await fake.kill();
  });

  // The outer run has a network that its tests are using
  process.env[runVariable] = basename(outer);

  await createNetwork({});

  delete process.env[runVariable];

  const res = await runTests({
    env: {[runVariable]: basename(outer), [variable]: outer},
    file: 'passes',
    options: [],
    specs: '[]',
  });

  return deepEqual({
    code: res.code,
    is_left: existsSync(outer),
    networks: fake.networks.filter(n => !n.is_removed).length,
  },
  {code: 1, is_left: true, networks: 1});
});

test('A terminated run waits for its tests to stop to clean up', async t => {
  const fake = await fakeDocker({});

  t.after(fake.kill);

  const res = await runTests({
    file: 'stops_slowly',
    is_interrupted: true,
    options: [],
    signal: 'SIGTERM',
    specs: '[]',
  });

  return deepEqual({
    code: res.code,
    networks: fake.networks.map(n => !!n.is_removed),
  },
  {code: terminatedExitCode, networks: [true]});
});

test('A run interrupted while making a container removes it', async t => {
  // Containers are slow to create, and the chain of the template never answers
  const fake = await fakeDocker({
    create_delay_ms: 500,
    images: [dockerBitcoindImage],
  });

  t.after(fake.kill);

  const res = await runTests({
    file: 'passes',
    is_interrupted: true,
    // The container is being created, but Docker has not made it yet
    is_ready: () => fake.requests.includes('POST /containers/create'),
    options: [],
    specs: '[{}]',
  });

  return deepEqual({
    code: res.code,
    containers: fake.containers.map(n => !!n.is_removed),
    is_left: res.is_left,
    networks: fake.networks.map(n => !!n.is_removed),
  },
  {
    code: interruptedExitCode,
    containers: [true],
    is_left: false,
    networks: [true],
  });
});

test('A test stopped while making a container has it removed', async t => {
  // Containers are slow to create, so one is being made when tests stop
  const fake = await fakeDocker({create_delay_ms: 500, images: ['image']});

  t.after(fake.kill);

  const res = await runTests({
    file: 'makes_container',
    is_interrupted: true,
    is_ready: () => fake.requests.includes('POST /containers/create'),
    options: [],
    signal: 'SIGTERM',
    specs: '[]',
  });

  return deepEqual({
    code: res.code,
    containers: fake.containers.map(n => !!n.is_removed),
  },
  {code: terminatedExitCode, containers: [true]});
});

test('A test that exits while making a container has it removed', async t => {
  // Containers are slow to create, so one is being made when the test exits
  const fake = await fakeDocker({create_delay_ms: 500, images: ['image']});

  t.after(fake.kill);

  const res = await runTests({
    file: 'exits_while_making',
    is_interrupted: true,
    is_ready: () => fake.requests.includes('POST /containers/create'),
    options: [],
    signal: 'SIGTERM',
    specs: '[]',
  });

  return deepEqual({
    code: res.code,
    containers: fake.containers.map(n => !!n.is_removed),
  },
  {code: terminatedExitCode, containers: [true]});
});
