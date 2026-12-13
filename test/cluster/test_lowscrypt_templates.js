const {deepEqual} = require('node:assert').strict;
const test = require('node:test');

const {cleanUpLightningClusters} = require('./../../cluster');
const {dockerBitcoindImage} = require('./../../bitcoind/constants');
const {dockerLndImage} = require('./../../lnd/constants');
const fastForward = require('./../docker/fast_forward');
const {globalSetup} = require('./../../cluster/global_setup');
const {globalTeardown} = require('./../../cluster/global_setup');
const lowscryptImageName = require('./../lnd/lowscrypt_image');
const {prepareLightningClusters} = require('./../../cluster');
const {spawnLightningCluster} = require('./../../cluster');
const startDocker = require('./template_docker');

const isLnd = n => n.Image !== dockerBitcoindImage;
const [, tag] = dockerLndImage.split(':');
const lowscryptImage = lowscryptImageName({tag});
const variable = 'LN_DOCKER_DAEMONS_TEMPLATES';

// Tests use the default image versions, whatever is set for the shell
delete process.env.DOCKER_BITCOIND_VERSION;
delete process.env.DOCKER_LND_VERSION;

// Prepare lowscrypt templates, restore a cluster, then describe what ran
const prepareAndRestore = async args => {
  const {fake, lnds} = await startDocker(args);

  await prepareLightningClusters({is_lowscrypt: true, specs: [{size: 2}]});

  const built = fake.containers.filter(isLnd).map(n => n.Image);
  const restoring = fake.containers.length;

  const cluster = await spawnLightningCluster({size: 2});

  const restored = fake.containers.slice(restoring).filter(isLnd);

  await cluster.kill({});

  await cleanUpLightningClusters({});

  await fake.kill();

  return {
    built,
    builds: fake.builds.map(n => n.t),
    restored: restored.map(n => n.Image),
    unlocked: lnds.filter(n => n.calls.includes('unlockWallet')).length,
  };
};

test('Template wallets are made by an LND built to unlock fast', async () => {
  // Restores run the release LND, which unlocks the template wallets
  return deepEqual(await prepareAndRestore({}), {
    built: [lowscryptImage, lowscryptImage],
    builds: [lowscryptImage],
    restored: [dockerLndImage, dockerLndImage],
    unlocked: 2,
  });
});

test('An LND built for an earlier run is used again', async () => {
  const images = [dockerBitcoindImage, dockerLndImage, lowscryptImage];

  const res = await prepareAndRestore({docker: {images}});

  return deepEqual({builds: res.builds, built: res.built}, {
    builds: [],
    built: [lowscryptImage, lowscryptImage],
  });
});

test('A failure to build the LND fails before making anything', async t => {
  const {fake} = await startDocker({docker: {fail: {build: 'step'}}});

  t.after(fake.kill);

  const run = () => prepareLightningClusters({
    is_lowscrypt: true,
    specs: [{size: 2}],
  });

  const error = await fastForward({run, context: t}).catch(err => err);

  return deepEqual({
    containers: fake.containers.length,
    error: error.slice(0, 2),
    networks: fake.networks.length,
    variable: process.env[variable],
  },
  {
    containers: 0,
    error: [503, 'FailedToBuildLowscryptImage'],
    networks: 0,
    variable: undefined,
  });
});

test('The global setup builds the LND when asked in the env', async t => {
  const {fake} = await startDocker({});

  t.after(async () => {
    delete process.env.LN_DOCKER_DAEMONS_CLUSTERS;
    delete process.env.LN_DOCKER_DAEMONS_LOWSCRYPT;

    return await fake.kill();
  });

  process.env.LN_DOCKER_DAEMONS_CLUSTERS = '[{}]';
  process.env.LN_DOCKER_DAEMONS_LOWSCRYPT = '1';

  await globalSetup();

  const built = fake.containers.filter(isLnd).map(n => n.Image);

  await globalTeardown();

  return deepEqual({built, builds: fake.builds.map(n => n.t)}, {
    built: [lowscryptImage],
    builds: [lowscryptImage],
  });
});

test('No LND is built when there are no templates to make', async t => {
  const {fake} = await startDocker({});

  t.after(fake.kill);

  await prepareLightningClusters({is_lowscrypt: true, specs: []});

  await cleanUpLightningClusters({});

  return deepEqual(fake.builds, []);
});

test('Templates are made by the release LND unless asked', async t => {
  const {fake} = await startDocker({});

  t.after(fake.kill);

  await prepareLightningClusters({specs: [{}]});

  const built = fake.containers.filter(isLnd).map(n => n.Image);

  await cleanUpLightningClusters({});

  return deepEqual({built, builds: fake.builds.length}, {
    built: [dockerLndImage],
    builds: 0,
  });
});
