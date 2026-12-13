const {deepEqual} = require('node:assert').strict;
const {existsSync} = require('node:fs');
const test = require('node:test');

const {getWalletInfo} = require('lightning');

const {channel} = require('./../setup/fake_lnd');
const {cleanUpLightningClusters} = require('./../../cluster');
const fastForward = require('./../docker/fast_forward');
const {nodeKey} = require('./../lnd/fake_lnd_server');
const {prepareLightningClusters} = require('./../../cluster');
const {spawnLightningCluster} = require('./../../cluster');
const startDocker = require('./template_docker');

const line = {capacity: 1e6, give_tokens: 0, is_private: false};
const running = containers => containers.filter(n => !n.is_removed);
const variable = 'LN_DOCKER_DAEMONS_TEMPLATES';

// Tests use the default image versions, whatever is set for the shell
delete process.env.DOCKER_BITCOIND_VERSION;
delete process.env.DOCKER_LND_VERSION;

// Prepare templates, spawn a cluster, describe it, then remove everything
const prepareAndSpawn = async args => {
  const {fake, lnds} = await startDocker(args);

  const {templates_dir} = await prepareLightningClusters({specs: args.specs});

  const built = fake.containers.length;
  const restoring = lnds.length;

  const cluster = await spawnLightningCluster(args.args);

  const live = running(fake.containers).length;
  const restored = lnds.slice(restoring);

  await cluster.kill({});

  // Killing the cluster leaves nothing, before cleaning up removes leftovers
  const left = running(fake.containers).length;
  const networks = fake.networks.filter(n => !n.is_removed).length;

  await cleanUpLightningClusters({});

  await fake.kill();

  return {
    built,
    left,
    live,
    networks,
    channels: cluster.channels,
    ids: cluster.nodes.map(n => n.id).sort(),
    is_cleaned_up: !existsSync(templates_dir) && !process.env[variable],
    killed: fake.containers.filter(n => !!n.is_killed).length,
    unlocked: restored.filter(n => n.calls.includes('unlockWallet')).length,
  };
};

const tests = [
  {
    args: {capacity: 1e6, size: 2},
    description: 'A cluster with a channel is restored from its template',
    expected: {
      built: 3,
      channels: [{...channel, ...line, from: 0, to: 1}],
      ids: [nodeKey(1), nodeKey(2)],
      is_cleaned_up: true,
      killed: 3,
      left: 0,
      live: 3,
      networks: 0,
      unlocked: 2,
    },
    specs: [{capacity: 1e6, size: 2}, {capacity: 1e6, size: 2}],
  },
  {
    args: {lnd_configuration: ['--alias=other']},
    description: 'A single node is restored from its template',
    expected: {
      built: 2,
      channels: [],
      ids: [nodeKey(1)],
      is_cleaned_up: true,
      killed: 2,
      left: 0,
      live: 2,
      networks: 0,
      unlocked: 1,
    },
    specs: [{lnd_configuration: ['--alias=other']}],
  },
  {
    args: {size: 2},
    description: 'A cluster without a template is made from scratch',
    expected: {
      built: 2,
      channels: [],
      ids: [nodeKey(2), nodeKey(3)],
      is_cleaned_up: true,
      killed: 0,
      left: 0,
      live: 4,
      networks: 0,
      unlocked: 0,
    },
    specs: [{}],
  },
  {
    args: {capacity: 1e6, size: 2},
    description: 'Nodes that are slow to know channels are waited for',
    expected: {
      built: 3,
      channels: [{...channel, ...line, from: 0, to: 1}],
      ids: [nodeKey(1), nodeKey(2)],
      is_cleaned_up: true,
      killed: 3,
      left: 0,
      live: 3,
      networks: 0,
      unlocked: 2,
    },
    lnd: {
      behavior: {
        announced: [null, false, true],
        listed: [null, false, true],
        // Slow while opening, then slow again while building the template
        policies: [null, false, true, null, false, true],
      },
    },
    specs: [{capacity: 1e6, size: 2}],
  },
];

tests.forEach(({args, description, expected, lnd, specs}) => {
  return test(description, async t => {
    const run = () => prepareAndSpawn({args, lnd, specs});

    return deepEqual(await fastForward({run, context: t}), expected);
  });
});

test('The nodes of a restored cluster can be used and stopped', async t => {
  const {fake, lnds} = await startDocker({});

  // Clean up while the fake Docker is still running
  t.after(async () => {
    await cleanUpLightningClusters({});

    return await fake.kill();
  });

  await prepareLightningClusters({specs: [{size: 2}]});

  const restoring = lnds.length;

  const {kill, nodes} = await spawnLightningCluster({size: 2});

  const [first, second] = nodes;
  const [, restored] = lnds.slice(restoring);

  await first.kill({});

  // The chain keeps running for the nodes that are left
  const afterFirst = running(fake.containers).length;

  await second.generate({count: 1});

  const macaroon = restored.macaroon.toString('hex');

  const wallet = await getWalletInfo(second.rpc({macaroon}));

  await second.kill({});

  const afterSecond = running(fake.containers).length;

  // Killing the cluster after its nodes is harmless
  await kill({});

  return deepEqual({
    afterFirst,
    afterSecond,
    socket: second.socket,
    tower: second.tower.startsWith('localhost:'),
    wallet: wallet.public_key,
  },
  {
    afterFirst: 2,
    afterSecond: 0,
    socket: `${fake.containers[fake.containers.length - 1].ip}:9735`,
    tower: true,
    wallet: second.id,
  });
});

// Prepare a template, count the graph checks of the nodes that built it, then
// restore the cluster and describe it
const checkedAndRestored = async args => {
  const {fake, lnds} = await startDocker({});

  await prepareLightningClusters({specs: [args.spec]});

  const building = lnds.map(lnd => ({
    channels: lnd.calls.filter(n => n === 'getChanInfo').length,
    id: lnd.public_key,
    nodes: lnd.calls.filter(n => n === 'getNodeInfo').length,
  }));

  const restoring = lnds.length;

  const cluster = await spawnLightningCluster(args.spec);

  const restored = lnds.slice(restoring);

  // Restored nodes have the identities of the nodes that built the template
  const checked = cluster.nodes.map(node => {
    const built = building.find(n => n.id === node.id);

    return {channels: built.channels, nodes: built.nodes};
  });

  await cluster.kill({});

  await cleanUpLightningClusters({});

  await fake.kill();

  return {
    checked,
    channels: cluster.channels,
    unlocked: restored.filter(n => n.calls.includes('unlockWallet')).length,
  };
};

const checkTests = [
  {
    description: 'A private channel is checked by its own two nodes only',
    expected: {
      // The node with no channel is not asked, and nothing is announced
      checked: [
        {channels: 2, nodes: 0},
        {channels: 2, nodes: 0},
        {channels: 0, nodes: 0},
      ],
      channels: [{
        ...channel,
        capacity: 1e6,
        from: 0,
        give_tokens: 1e5,
        is_private: true,
        to: 1,
      }],
      unlocked: 3,
    },
    spec: {
      channels: [{capacity: 1e6, give_tokens: 1e5, is_private: true}],
      size: 3,
    },
  },
  {
    description: 'A public channel is checked by every node it reaches',
    expected: {
      // Every node knows the public channel and the nodes announcing it
      checked: [
        {channels: 2, nodes: 2},
        {channels: 4, nodes: 2},
        {channels: 3, nodes: 2},
      ],
      channels: [
        {...channel, ...line, from: 0, to: 1},
        {...channel, ...line, from: 1, is_private: true, to: 2},
      ],
      unlocked: 3,
    },
    spec: {
      channels: [{capacity: 1e6}, {capacity: 1e6, is_private: true}],
      size: 3,
    },
  },
];

checkTests.forEach(({description, expected, spec}) => {
  return test(description, async t => {
    const run = () => checkedAndRestored({spec});

    return deepEqual(await fastForward({run, context: t}), expected);
  });
});
