const {deepEqual} = require('node:assert').strict;
const {getWalletInfo} = require('lightning');
const {rejects} = require('node:assert').strict;
const test = require('node:test');

const bitcoindDaemon = require('./../docker/bitcoind_daemon');
const {channel} = require('./../setup/fake_lnd');
const {dockerBitcoindImage} = require('./../../bitcoind/constants');
const {dockerLndImage} = require('./../../lnd/constants');
const fakeDocker = require('./../docker/fake_docker');
const fastForward = require('./../docker/fast_forward');
const lndDaemon = require('./../docker/lnd_daemon');
const method = require('./../../cluster/spawn_lightning_cluster');
const {nodeKey} = require('./../lnd/fake_lnd_server');

const clusterAddress = '2N8hwP1WmJrFF5QWABn38y63uYLhnJYJYTF';
const {firstPickedPort} = fakeDocker;
const images = [dockerBitcoindImage, dockerLndImage];
const isOpener = lnd => lnd.calls.includes('openChannel');
const line = {capacity: 1e6, give_tokens: 0, is_private: false};
const mined = chains => chains.flatMap(n => n.addresses.slice(1)).length;
const neverStarting = [...Array(25)].map(() => dockerBitcoindImage);
const running = containers => containers.filter(n => !n.is_removed);

// Tests use the default image versions, whatever is set for the shell
delete process.env.DOCKER_BITCOIND_VERSION;
delete process.env.DOCKER_LND_VERSION;

// Spawn a cluster, describe what was started, then stop it
const spawn = async args => {
  const cluster = await method(args.args);

  const ids = cluster.nodes.map(node => node.id);
  const live = running(args.fake.containers).length;
  const openers = args.lnds.filter(isOpener).map(n => n.public_key);

  await cluster.kill({});

  return {
    live,
    channels: cluster.channels,
    created: args.fake.containers.length,
    ids: [...ids].sort(),
    mined: mined(args.bitcoinds),
    openers: openers.map(n => ids.indexOf(n)).sort(),
    peers: args.bitcoinds.flatMap(n => n.peers).length,
  };
};

// Start a fake Docker whose containers run a fake bitcoind or a fake LND
const startDocker = async args => {
  const bitcoinds = [];
  const lnds = [];

  const fake = await fakeDocker({
    images,
    daemons: {
      [dockerBitcoindImage]: bitcoindDaemon({
        ...args.bitcoind,
        started: bitcoinds,
      }),
      [dockerLndImage]: lndDaemon({started: lnds}),
    },
    ...args.docker,
  });

  return {bitcoinds, fake, lnds};
};

// Use the node of a default cluster, describe it, then stop the cluster
const useNode = async args => {
  const cluster = await method({});

  const [bitcoind] = args.bitcoinds;
  const [lnd] = args.lnds;
  const [node] = cluster.nodes;

  const badMacaroon = node.rpc({macaroon: '00'});
  const macaroon = lnd.macaroon.toString('hex');

  const wallet = await getWalletInfo({lnd: node.lnd});
  const withMacaroon = await getWalletInfo(node.rpc({macaroon}));

  // A macaroon that is given is the macaroon that is used
  const [code, message] = await getWalletInfo(badMacaroon).catch(err => err);

  await node.generate({count: 1});

  await cluster.kill({});

  return {
    id: node.id,
    mined_to: bitcoind.addresses,
    refused: [code, message],
    socket: node.socket,
    tower: node.tower,
    wallet: wallet.public_key,
    wallet_with_macaroon: withMacaroon.public_key,
  };
};

const tests = [
  {
    args: {},
    description: 'A single node is started by default',
    expected: {
      channels: [],
      created: 2,
      ids: [nodeKey(1)],
      live: 2,
      mined: 1,
      openers: [],
      peers: 0,
    },
  },
  {
    args: {size: null},
    description: 'A single node is started when the size is null',
    expected: {
      channels: [],
      created: 2,
      ids: [nodeKey(1)],
      live: 2,
      mined: 1,
      openers: [],
      peers: 0,
    },
  },
  {
    args: {channels: []},
    description: 'A single node can be asked for no channels',
    expected: {
      channels: [],
      created: 2,
      ids: [nodeKey(1)],
      live: 2,
      mined: 1,
      openers: [],
      peers: 0,
    },
  },
  {
    args: {capacity: 1e6},
    description: 'A single node has no partner to open a channel to',
    expected: {
      channels: [],
      created: 2,
      ids: [nodeKey(1)],
      live: 2,
      mined: 1,
      openers: [],
      peers: 0,
    },
  },
  {
    args: {capacity: 1e6, size: 2},
    description: 'Nodes are connected and open channels in a line',
    expected: {
      channels: [{...channel, ...line, from: 0, to: 1}],
      created: 4,
      ids: [nodeKey(1), nodeKey(2)],
      live: 4,
      mined: 2 + 1 + 100 + 6,
      openers: [0],
      peers: 1,
    },
  },
  {
    args: {capacity: 1e6, size: 3},
    description: 'Funds are matured once and channels open together',
    expected: {
      channels: [
        {...channel, ...line, from: 0, to: 1},
        {...channel, ...line, from: 1, to: 2},
      ],
      created: 6,
      ids: [nodeKey(1), nodeKey(2), nodeKey(3)],
      live: 6,
      mined: 3 + 2 + 100 + 6,
      openers: [0, 1],
      peers: 3,
    },
  },
  {
    args: {
      channels: [
        {capacity: 1e6},
        {capacity: 2e6, give_tokens: 5e5, is_private: true},
      ],
      size: 3,
    },
    description: 'Each channel opens with its own settings',
    expected: {
      channels: [
        {...channel, ...line, from: 0, to: 1},
        {
          ...channel,
          capacity: 2e6,
          from: 1,
          give_tokens: 5e5,
          is_private: true,
          to: 2,
        },
      ],
      created: 6,
      ids: [nodeKey(1), nodeKey(2), nodeKey(3)],
      live: 6,
      mined: 3 + 2 + 100 + 6,
      openers: [0, 1],
      peers: 3,
    },
  },
  {
    args: {channels: [{capacity: 1e6}], size: 3},
    description: 'Fewer channels than node pairs leave the last nodes out',
    expected: {
      channels: [{...channel, ...line, from: 0, to: 1}],
      created: 6,
      ids: [nodeKey(1), nodeKey(2), nodeKey(3)],
      live: 6,
      mined: 3 + 1 + 100 + 6,
      openers: [0],
      peers: 3,
    },
  },
  {
    args: {size: 2},
    description: 'A failed start is retried, stopping nodes that started',
    docker: {fail: {creates: [dockerLndImage]}},
    expected: {
      channels: [],
      created: 7,
      ids: [nodeKey(2), nodeKey(3)],
      live: 4,
      mined: 4,
      openers: [],
      peers: 1,
    },
  },
  {
    args: {capacity: -1},
    description: 'A channel capacity is expected to be positive',
    error: [400, 'ExpectedPositiveClusterChannelCapacity'],
  },
  {
    args: {capacity: 1.5},
    description: 'A channel capacity is expected to be a whole number',
    error: [400, 'ExpectedPositiveClusterChannelCapacity'],
  },
  {
    args: {capacity: 1e6, channels: [], size: 2},
    description: 'Channels are asked for by capacity or one by one',
    error: [400, 'ExpectedValidClusterChannels'],
  },
  {
    args: {channels: {capacity: 1e6}, size: 2},
    description: 'Channels are expected to be an array',
    error: [400, 'ExpectedValidClusterChannels'],
  },
  {
    args: {channels: [{capacity: 1e6}, {capacity: 1e6}], size: 2},
    description: 'There are fewer channels than nodes',
    error: [400, 'ExpectedValidClusterChannels'],
  },
  {
    args: {channels: [null], size: 2},
    description: 'Channels are expected to be described',
    error: [400, 'ExpectedValidClusterChannels'],
  },
  {
    args: {channels: [{capacity: 0}], size: 2},
    description: 'A channel is expected to have a capacity',
    error: [400, 'ExpectedValidClusterChannels'],
  },
  {
    args: {channels: [{capacity: 1e6, give_tokens: 1e6}], size: 2},
    description: 'A channel is expected to give less than its capacity',
    error: [400, 'ExpectedValidClusterChannels'],
  },
  {
    args: {channels: [{capacity: 1e6, give_tokens: -1}], size: 2},
    description: 'A channel is expected to give a positive amount',
    error: [400, 'ExpectedValidClusterChannels'],
  },
  {
    args: {channels: [{capacity: 1e6, give_tokens: 1.5}], size: 2},
    description: 'A channel is expected to give a whole amount',
    error: [400, 'ExpectedValidClusterChannels'],
  },
  {
    args: {channels: [{capacity: 1e6, is_private: 1}], size: 2},
    description: 'A channel is expected to be private or not',
    error: [400, 'ExpectedValidClusterChannels'],
  },
  {
    args: {
      channels: [{capacity: 1e6, give_tokens: 1, is_private: 1}],
      size: 2,
    },
    description: 'A channel that gives is expected to be private or not',
    error: [400, 'ExpectedValidClusterChannels'],
  },
  {
    args: {size: 0},
    description: 'A cluster size is expected not to be zero',
    error: [400, 'ExpectedPositiveClusterSize'],
  },
  {
    args: {size: -1},
    description: 'A cluster size is expected not to be negative',
    error: [400, 'ExpectedPositiveClusterSize'],
  },
  {
    args: {size: 1.5},
    description: 'A cluster size is expected to be a whole number',
    error: [400, 'ExpectedPositiveClusterSize'],
  },
  {
    args: {},
    description: 'A failure to start a node is returned',
    docker: {fail: {creates: neverStarting}},
    error: [503, 'UnexpectedErrorCreatingDockerContainer'],
  },
  {
    args: {size: 2},
    bitcoind: {is_refusing_peers: true},
    description: 'A failure to connect the nodes stops every node',
    error: [
      503,
      'UnexpectedErrorFromRpcCommand',
      {cmd: 'addnode', code: -1, message: 'Cannot add the peer'},
    ],
  },
  {
    args: {capacity: 1e6, size: 2},
    bitcoind: {failing_count: 100},
    description: 'A failure to fund a channel stops every node',
    error: [
      503,
      'UnexpectedErrorFromRpcCommand',
      {
        cmd: 'generatetoaddress',
        code: -1,
        message: 'Cannot mine that many blocks',
      },
    ],
  },
];

tests.forEach(({args, bitcoind, description, docker, error, expected}) => {
  return test(description, async t => {
    const {bitcoinds, fake, lnds} = await startDocker({bitcoind, docker});

    t.after(fake.kill);

    const run = () => spawn({args, bitcoinds, fake, lnds});

    if (!!error) {
      await rejects(fastForward({run, context: t}), error);
    } else {
      deepEqual(await run(), expected);
    }

    // Nothing is left running
    return deepEqual(running(fake.containers), []);
  });
});

test('The node of a default cluster can be used', async t => {
  const {bitcoinds, fake, lnds} = await startDocker({});

  t.after(fake.kill);

  deepEqual(await useNode({bitcoinds, lnds}), {
    id: nodeKey(1),
    mined_to: ['genesis', clusterAddress, 'bcrt1qfake'],
    refused: [503, 'GetWalletInfoErr'],
    socket: '172.17.0.3:9735',
    tower: `localhost:${firstPickedPort}`,
    wallet: nodeKey(1),
    wallet_with_macaroon: nodeKey(1),
  });

  return deepEqual(running(fake.containers), []);
});
