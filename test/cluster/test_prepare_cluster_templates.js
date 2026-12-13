const {basename} = require('node:path');
const {chmodSync} = require('node:fs');
const {dirname} = require('node:path');
const {deepEqual} = require('node:assert').strict;
const http = require('node:http');
const {existsSync} = require('node:fs');
const {join} = require('node:path');
const {mkdirSync} = require('node:fs');
const {mkdtempSync} = require('node:fs');
const {readdirSync} = require('node:fs');
const {rejects} = require('node:assert').strict;
const {rmSync} = require('node:fs');
const test = require('node:test');
const {tmpdir} = require('node:os');
const {writeFileSync} = require('node:fs');


const buildClusterTemplate = require('./../../cluster/build_cluster_template');
const {cleanUpLightningClusters} = require('./../../cluster');
const {createNetwork} = require('./../../docker');
const {dockerLndImage} = require('./../../lnd/constants');
const fastForward = require('./../docker/fast_forward');
const {globalSetup} = require('./../../cluster/global_setup');
const {globalTeardown} = require('./../../cluster/global_setup');
const {prepareLightningClusters} = require('./../../cluster');
const {runVariable} = require('./../../docker/constants');
const startDocker = require('./template_docker');
const templateKey = require('./../../cluster/template_key');

const chainData = '/home/bitcoin/.bitcoin';
const prefix = 'ln-docker-daemons-';
const readOnlyMode = 0o500;
const running = containers => containers.filter(n => !n.is_removed);
const variable = 'LN_DOCKER_DAEMONS_TEMPLATES';
const writableMode = 0o700;

// Tests use the default image versions, whatever is set for the shell
delete process.env.DOCKER_BITCOIND_VERSION;
delete process.env.DOCKER_LND_VERSION;

// Prepare templates, describe the failure, then check nothing is left
const prepareFailure = async args => {
  const {fake} = await startDocker(args);

  const error = await prepareLightningClusters(args.args).catch(err => err);

  await fake.kill();

  return {
    error: error.slice(0, 2),
    left: running(fake.containers).length,
    networks: fake.networks.filter(n => !n.is_removed).length,
    variable: process.env[variable],
  };
};

const prepareFailures = [
  {
    args: {},
    description: 'Cluster specs are expected',
    error: [400, 'ExpectedArrayOfClusterSpecsToPrepare'],
  },
  {
    args: {specs: [null]},
    description: 'Cluster specs are expected to be objects',
    error: [400, 'ExpectedValidClusterSpecsToPrepare'],
  },
  {
    args: {specs: [{capacity: 1.5}]},
    description: 'Cluster specs are expected to have valid capacities',
    error: [400, 'ExpectedValidClusterSpecsToPrepare'],
  },
  {
    args: {specs: [{size: 0}]},
    description: 'Cluster specs are expected to have valid sizes',
    error: [400, 'ExpectedValidClusterSpecsToPrepare'],
  },
  {
    args: {specs: [{channels: [{capacity: 1e6}], size: 1}]},
    description: 'Cluster specs are expected to have valid channels',
    error: [400, 'ExpectedValidClusterSpecsToPrepare'],
  },
  {
    args: {specs: [{}]},
    description: 'A failure to make a network for a template is returned',
    docker: {fail: {networks: 'create'}},
    error: [503, 'UnexpectedErrorCreatingDockerNetwork'],
  },
  {
    args: {specs: [{}, {size: 2}, {size: 3}]},
    description: 'No more templates are built after one fails',
    docker: {fail: {networks: 'create'}},
    error: [503, 'UnexpectedErrorCreatingDockerNetwork'],
  },
  {
    args: {specs: [{size: 2}]},
    description: 'A failure to start template nodes stops the chain',
    docker: {fail: {creates: [dockerLndImage]}},
    error: [503, 'UnexpectedErrorCreatingDockerContainer'],
  },
  {
    args: {specs: [{}]},
    bitcoind: {generate: 'error'},
    description: 'A failure to mine before starting template LNDs is returned',
    error: [503, 'UnexpectedErrorFromRpcCommand'],
  },
  {
    args: {specs: [{}]},
    description: 'A failure to stop template nodes is returned',
    docker: {fail: {stops: 1}},
    error: [503, 'UnexpectedErrorStoppingDocker'],
  },
  {
    args: {specs: [{}]},
    description: 'A failure to get template data is returned',
    docker: {fail: {archives: [chainData]}},
    error: [503, 'UnexpectedErrorGettingDockerArchive'],
  },
];

prepareFailures.forEach(args => {
  return test(args.description, async t => {
    const run = () => prepareFailure(args);

    const res = await fastForward({run, context: t});

    return deepEqual(res, {
      error: args.error,
      left: 0,
      networks: 0,
      variable: undefined,
    });
  });
});

// Build a template into a directory set up by the test, describing failures
const buildFailure = async args => {
  const {fake} = await startDocker({});

  const directory = args.directory();

  const error = await buildClusterTemplate({directory}).catch(err => err);

  rmSync(directory, {force: true, recursive: true});

  await fake.kill();

  return {error: error.slice(0, 2), left: running(fake.containers).length};
};

const buildFailures = [
  {
    description: 'A failure to make the template directory is returned',
    directory: () => {
      writeFileSync(join(tmpdir(), 'not-a-directory'), '');

      return join(tmpdir(), 'not-a-directory');
    },
    error: [503, 'UnexpectedErrorMakingTemplateDirectory'],
  },
  {
    description: 'A failure to write template data is returned',
    directory: () => {
      const directory = mkdtempSync(join(tmpdir(), 'template-'));

      mkdirSync(join(directory, templateKey({}).key, 'lnd-0.tar.gz'), {
        recursive: true,
      });

      return directory;
    },
    error: [503, 'UnexpectedErrorWritingTemplateData'],
  },
  {
    description: 'A failure to write the template manifest is returned',
    directory: () => {
      const directory = mkdtempSync(join(tmpdir(), 'template-'));

      mkdirSync(join(directory, templateKey({}).key, 'manifest.json'), {
        recursive: true,
      });

      return directory;
    },
    error: [503, 'UnexpectedErrorWritingTemplateManifest'],
  },
];

buildFailures.forEach(({description, directory, error}) => {
  return test(description, async () => {
    return deepEqual(await buildFailure({directory}), {error, left: 0});
  });
});

test('A run inherited from a parent process is left alone', async t => {
  const {fake} = await startDocker({});
  const directory = mkdtempSync(join(tmpdir(), 'ln-docker-daemons-'));

  t.after(async () => {
    delete process.env[runVariable];
    delete process.env[variable];

    rmSync(directory, {recursive: true});

    return await fake.kill();
  });

  // A parent process prepared this run, with a network of its own
  process.env[runVariable] = basename(directory);
  process.env[variable] = directory;

  await createNetwork({});

  const call = prepareLightningClusters({specs: []});

  await rejects(call, [400, 'ExpectedNoClusterRunOfParentProcessToPrepare']);

  await cleanUpLightningClusters({});

  return deepEqual({
    is_left: existsSync(directory),
    networks: fake.networks.filter(n => !n.is_removed).length,
  },
  {is_left: true, networks: 1});
});

test('A failure to remove templates can be retried', async t => {
  const {fake} = await startDocker({});
  const parent = mkdtempSync(join(tmpdir(), 'parent-'));

  t.after(async () => {
    delete process.env.TMPDIR;

    chmodSync(parent, writableMode);
    rmSync(parent, {force: true, recursive: true});

    return await fake.kill();
  });

  process.env.TMPDIR = parent;

  const {templates_dir} = await prepareLightningClusters({specs: []});

  // Nothing can be removed from the parent, so the templates stay
  chmodSync(parent, readOnlyMode);

  const call = cleanUpLightningClusters({});

  await rejects(call, [503, 'UnexpectedErrorRemovingTemplatesDir']);

  const isKept = process.env[variable] === templates_dir;

  chmodSync(parent, writableMode);

  await cleanUpLightningClusters({});

  return deepEqual({
    is_kept: isKept,
    is_removed: !existsSync(templates_dir),
    variable: process.env[variable],
  },
  {is_kept: true, is_removed: true, variable: undefined});
});

test('A run is removed after Docker failed to clean it up', async t => {
  const {fake} = await startDocker({});

  t.after(fake.kill);

  const {templates_dir} = await prepareLightningClusters({specs: []});

  // A network of the run is left over, as from a test that threw
  await createNetwork({});

  fake.fail.lists = 'containers';

  const call = cleanUpLightningClusters({});

  await rejects(call, [503, 'UnexpectedErrorListingRunContainers']);

  const isKept = existsSync(templates_dir);

  // Making Docker objects stays stopped while the run is being removed
  const [, refused, {err}] = await createNetwork({}).catch(err => err);

  delete fake.fail.lists;

  await cleanUpLightningClusters({});

  // Docker objects can be made again once the run is removed
  await createNetwork({});

  return deepEqual({
    refused,
    is_kept: isKept,
    status: err.statusCode,
    is_removed: !existsSync(templates_dir),
    networks: fake.networks.map(n => !!n.is_removed),
  },
  {
    is_kept: true,
    is_removed: true,
    networks: [true, false],
    refused: 'UnexpectedErrorCreatingDockerNetwork',
    status: 503,
  });
});

test('Only one of two runs prepared at the same time is made', async t => {
  const {fake} = await startDocker({});
  const parent = mkdtempSync(join(tmpdir(), 'parent-'));

  t.after(async () => {
    delete process.env.TMPDIR;

    rmSync(parent, {recursive: true});

    return await fake.kill();
  });

  process.env.TMPDIR = parent;

  const [first, second] = await Promise.allSettled([
    prepareLightningClusters({specs: []}),
    prepareLightningClusters({specs: []}),
  ]);

  await cleanUpLightningClusters({});

  return deepEqual({
    first: first.status,
    left: readdirSync(parent),
    second: second.reason,
  },
  {
    first: 'fulfilled',
    left: [],
    second: [400, 'ExpectedCleanUpBeforePreparingClustersAgain'],
  });
});

test('The global setup prepares templates that teardown removes', async t => {
  const {fake} = await startDocker({});

  t.after(fake.kill);

  delete process.env.LN_DOCKER_DAEMONS_CLUSTERS;

  const prepared = await globalSetup();

  const isMade = existsSync(prepared.templates_dir);

  await globalTeardown();

  return deepEqual({
    isMade,
    isRemoved: !existsSync(prepared.templates_dir),
    variable: process.env[variable],
  },
  {isMade: true, isRemoved: true, variable: undefined});
});

test('Preparing again before cleaning up is an error', async t => {
  const {fake} = await startDocker({});

  t.after(fake.kill);

  const {templates_dir} = await prepareLightningClusters({specs: []});

  const call = prepareLightningClusters({specs: []});

  await rejects(call, [400, 'ExpectedCleanUpBeforePreparingClustersAgain']);

  // The run that was prepared first is still the one cleaned up
  await cleanUpLightningClusters({});

  return deepEqual(existsSync(templates_dir), false);
});

test('A clean up once the directory is made removes it', async t => {
  const {fake} = await startDocker({});
  const parent = mkdtempSync(join(tmpdir(), 'parent-'));

  t.after(async () => {
    delete process.env.TMPDIR;

    rmSync(parent, {recursive: true});

    return await fake.kill();
  });

  process.env.TMPDIR = parent;

  const preparing = prepareLightningClusters({specs: []});

  const isMade = () => readdirSync(parent).some(n => n.startsWith(prefix));

  // Clean up as a signal handler would, once the directory is there
  while (!isMade()) {
    await new Promise(resolve => setImmediate(resolve));
  }

  await cleanUpLightningClusters({});

  await preparing;

  return deepEqual(readdirSync(parent), []);
});

test('Clean ups at the same time are one clean up of the run', async t => {
  const {fake} = await startDocker({});

  t.after(fake.kill);

  await prepareLightningClusters({specs: []});

  const first = cleanUpLightningClusters({});
  const second = cleanUpLightningClusters({});

  await first;

  // A run prepared after the first clean up is not touched by the second
  const {templates_dir} = await prepareLightningClusters({specs: []});

  await second;

  const isKept = process.env[variable] === templates_dir &&
    existsSync(templates_dir);

  await cleanUpLightningClusters({});

  const lists = fake.requests.filter(n => n === 'GET /containers/json');

  return deepEqual({is_kept: isKept, lists: lists.length}, {
    is_kept: true,
    lists: 2,
  });
});

test('A template built after a clean up leaves its directory', async t => {
  const {fake} = await startDocker({});

  t.after(fake.kill);

  // The templates directory was removed by a clean up while building
  const directory = join(mkdtempSync(join(tmpdir(), 'parent-')), 'removed');

  const error = await buildClusterTemplate({directory}).catch(err => err);

  const isRemade = existsSync(directory);

  rmSync(dirname(directory), {recursive: true});

  return deepEqual({error: error.slice(0, 2), is_remade: isRemade}, {
    error: [503, 'UnexpectedErrorMakingTemplateDirectory'],
    is_remade: false,
  });
});

test('Docker that cannot be proxied leaves nothing behind', async t => {
  const parent = mkdtempSync(join(tmpdir(), 'parent-'));

  t.after(() => {
    delete process.env.DOCKER_HOST;
    delete process.env.TMPDIR;

    return rmSync(parent, {recursive: true});
  });

  process.env.DOCKER_HOST = 'ssh://user@docker';
  process.env.TMPDIR = parent;

  const call = prepareLightningClusters({specs: []});

  await rejects(call, [400, 'ExpectedDockerHostThatIsNotSshToProxyDocker']);

  // Nothing is left of the run, so preparing can be tried again
  const again = prepareLightningClusters({specs: []});

  await rejects(again, [400, 'ExpectedDockerHostThatIsNotSshToProxyDocker']);

  return deepEqual(readdirSync(parent), []);
});

test('A failure to make the directory stops the proxy', async t => {
  const {fake} = await startDocker({});
  const parent = mkdtempSync(join(tmpdir(), 'parent-'));

  t.after(async () => {
    delete process.env.TMPDIR;

    chmodSync(parent, writableMode);
    rmSync(parent, {recursive: true});

    return await fake.kill();
  });

  process.env.TMPDIR = parent;

  const host = process.env.DOCKER_HOST;
  const {listen} = http.Server.prototype;

  // Once the proxy listens, nothing more can be made in the parent
  t.mock.method(http.Server.prototype, 'listen', function (...args) {
    chmodSync(parent, readOnlyMode);

    return listen.apply(this, args);
  });

  const call = prepareLightningClusters({specs: []});

  await rejects(call, [503, 'UnexpectedErrorMakingTemplatesDir']);

  t.mock.restoreAll();

  chmodSync(parent, writableMode);

  // Docker is talked to directly, and preparing can be tried again
  const {templates_dir} = await prepareLightningClusters({specs: []});

  await cleanUpLightningClusters({});

  return deepEqual({
    host: process.env.DOCKER_HOST,
    is_removed: !existsSync(templates_dir),
  },
  {host, is_removed: true});
});

test('A clean up while the run is starting cancels it', async t => {
  const {fake} = await startDocker({});
  const parent = mkdtempSync(join(tmpdir(), 'parent-'));

  t.after(async () => {
    delete process.env.TMPDIR;

    rmSync(parent, {recursive: true});

    return await fake.kill();
  });

  process.env.TMPDIR = parent;

  const host = process.env.DOCKER_HOST;

  const preparing = prepareLightningClusters({specs: []}).catch(err => err);

  // Clean up before anything of the run is made
  await cleanUpLightningClusters({});

  const cancelled = {error: await preparing, left: readdirSync(parent)};

  // Nothing of the run is active, so preparing can be done again
  await prepareLightningClusters({specs: []});

  await cleanUpLightningClusters({});

  return deepEqual({...cancelled, host: process.env.DOCKER_HOST}, {
    host,
    error: [503, 'PreparingClustersCancelledByCleanUp'],
    left: [],
  });
});
