const {deepEqual} = require('node:assert').strict;
const {join} = require('node:path');
const {mkdirSync} = require('node:fs');
const {rmSync} = require('node:fs');
const test = require('node:test');
const {writeFileSync} = require('node:fs');


const {cleanUpLightningClusters} = require('./../../cluster');
const {dockerLndImage} = require('./../../lnd/constants');
const fastForward = require('./../docker/fast_forward');
const {prepareLightningClusters} = require('./../../cluster');
const {spawnLightningCluster} = require('./../../cluster');
const startDocker = require('./template_docker');
const templateKey = require('./../../cluster/template_key');

const running = containers => containers.filter(n => !n.is_removed);

// Tests use the default image versions, whatever is set for the shell
delete process.env.DOCKER_BITCOIND_VERSION;
delete process.env.DOCKER_LND_VERSION;

// Prepare templates, then tamper with or fail the restore, then clean up
const restoreFailure = async args => {
  const build = await startDocker({});

  const {templates_dir} = await prepareLightningClusters({specs: [args.spec]});

  await build.fake.kill();

  const directory = join(templates_dir, templateKey(args.spec).key);

  if (!!args.tamper) {
    args.tamper(directory);
  }

  const {fake} = await startDocker(args);

  const error = await spawnLightningCluster(args.spec).catch(err => err);

  // A failed restore leaves nothing, before cleaning up removes leftovers
  const left = running(fake.containers).length;

  await cleanUpLightningClusters({});

  await fake.kill();

  return {error, left};
};

const failures = [
  {
    description: 'A template without its node data is not restored',
    error: [503, 'UnexpectedErrorReadingClusterTemplate'],
    spec: {size: 2},
    tamper: dir => rmSync(join(dir, 'lnd-1.tar.gz')),
  },
  {
    description: 'A template without its chain data is not restored',
    error: [503, 'UnexpectedErrorReadingClusterTemplate'],
    spec: {},
    tamper: dir => rmSync(join(dir, 'chain.tar.gz')),
  },
  {
    description: 'A template with a manifest that cannot be read is not used',
    error: [503, 'UnexpectedErrorReadingClusterTemplate'],
    spec: {},
    tamper: dir => {
      rmSync(join(dir, 'manifest.json'));

      return mkdirSync(join(dir, 'manifest.json'));
    },
  },
  {
    description: 'A template with a manifest that is not JSON is not restored',
    error: [503, 'ExpectedValidClusterTemplateManifest'],
    spec: {},
    tamper: dir => writeFileSync(join(dir, 'manifest.json'), '{'),
  },
  {
    description: 'A failure to start the restored nodes is returned',
    docker: {fail: {creates: [dockerLndImage]}},
    error: [503, 'UnexpectedErrorCreatingDockerContainer'],
    spec: {},
  },
  {
    description: 'A failure to connect restored nodes stops them',
    error: [503, 'UnexpectedErrorAddingPeer'],
    lnd: {behavior: {connects: [null]}},
    spec: {capacity: 1e6, size: 2},
  },
];

failures.forEach(({description, docker, error, lnd, spec, tamper}) => {
  return test(description, async t => {
    const run = () => restoreFailure({docker, lnd, spec, tamper});

    const res = await fastForward({run, context: t});

    return deepEqual({error: res.error.slice(0, 2), left: res.left}, {
      error,
      left: 0,
    });
  });
});

test('A failure to stop a restored node is returned', async t => {
  const build = await startDocker({});

  await prepareLightningClusters({specs: [{size: 2}]});

  await build.fake.kill();

  const {fake} = await startDocker({docker: {fail: {removes: 'error'}}});

  // Clean up while the fake Docker is still running, though removes fail
  t.after(async () => {
    await cleanUpLightningClusters({}).catch(err => err);

    return await fake.kill();
  });

  const {nodes} = await spawnLightningCluster({size: 2});

  const errors = [];

  // Each node returns its failure to stop, the last after the chain stops
  for (const node of nodes) {
    errors.push((await node.kill({}).catch(err => err))[1]);
  }

  return deepEqual(errors, [
    'UnexpectedErrorRemovingContainer',
    'UnexpectedErrorRemovingContainer',
  ]);
});
