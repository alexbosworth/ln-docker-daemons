const {deepEqual} = require('node:assert').strict;
const {rejects} = require('node:assert').strict;
const test = require('node:test');

const bitcoindDaemon = require('./../docker/bitcoind_daemon');
const {dockerBitcoindImage} = require('./../../bitcoind/constants');
const fakeDocker = require('./../docker/fake_docker');
const fastForward = require('./../docker/fast_forward');
const {generateToAddress} = require('./../../bitcoinrpc');
const {getBlockchainInfo} = require('./../../bitcoinrpc');
const method = require('./../../bitcoind/spawn_bitcoind_docker');

const binding = port => [{HostIp: '127.0.0.1', HostPort: port}];
const image = dockerBitcoindImage;
const isAuth = arg => arg.startsWith('--rpcauth=');
const running = containers => containers.filter(n => !n.is_removed);

// Tests use the default image version, whatever is set for the shell
delete process.env.DOCKER_BITCOIND_VERSION;

// The arguments Bitcoin Core is started with, other than its RPC auth
const startArgs = args => [
  '--disablewallet',
  '--listen=1',
  '--persistmempool=false',
  '--printtoconsole',
  '--regtest',
  '--rpcallowip=0.0.0.0/0',
  '--rpcbind=0.0.0.0',
  '--server',
  '--txindex',
  `--zmqpubrawblock=tcp://*:${args.block}`,
  `--zmqpubrawtx=tcp://*:${args.tx}`,
];

// Spawn Bitcoin Core, describe what was started, then stop it
const spawn = async args => {
  const res = await method(args.args);

  const [{Cmd, HostConfig}] = args.fake.containers;

  // Bitcoin Core only answers when the RPC details returned are right
  const {blocks} = await getBlockchainInfo({
    pass: res.rpc_pass,
    port: res.rpc_port,
    user: res.rpc_user,
  });

  await res.kill({});

  return {
    blocks,
    bindings: HostConfig.PortBindings,
    cmd: Cmd.filter(n => !isAuth(n)),
    host: res.host,
    rpc_user: res.rpc_user,
    zmq_block_port: res.zmq_block_port,
    zmq_tx_port: res.zmq_tx_port,
  };
};

// Start a fake Docker that runs a fake bitcoind for the Bitcoin Core image
const startDocker = docker => fakeDocker({
  daemons: {[image]: bitcoindDaemon({started: []})},
  images: [image],
  ...docker,
});

const tests = [
  {
    args: {},
    description: 'Bitcoin Core is started with an RPC port Docker picks',
    expected: {
      bindings: {'18443/tcp': binding('')},
      blocks: 1,
      cmd: startArgs({block: 28332, tx: 28333}),
      host: '172.17.0.2',
      rpc_user: 'bitcoinrpc',
      zmq_block_port: 28332,
      zmq_tx_port: 28333,
    },
  },
  {
    args: {
      p2p_port: 18444,
      rpc_port: 18443,
      zmq_block_port: 38332,
      zmq_tx_port: 38333,
    },
    description: 'Ports that are given are published',
    expected: {
      bindings: {
        '18443/tcp': binding('18443'),
        '18444/tcp': binding('18444'),
        '38332/tcp': binding('38332'),
        '38333/tcp': binding('38333'),
      },
      blocks: 1,
      cmd: startArgs({block: 38332, tx: 38333}),
      host: '172.17.0.2',
      rpc_user: 'bitcoinrpc',
      zmq_block_port: 38332,
      zmq_tx_port: 38333,
    },
  },
  {
    args: {
      configuration: ['--zmqpubhashblock=tcp://*:28334'],
      image: 'other/bitcoind:1',
      is_wallet_enabled: true,
    },
    description: 'Another image is started with its wallet and arguments',
    docker: {
      daemons: {'other/bitcoind:1': bitcoindDaemon({started: []})},
      images: ['other/bitcoind:1'],
    },
    expected: {
      bindings: {'18443/tcp': binding('')},
      blocks: 1,
      cmd: ['--disablewallet=0']
        .concat(startArgs({block: 28332, tx: 28333}).slice(1))
        .concat('--zmqpubhashblock=tcp://*:28334'),
      host: '172.17.0.2',
      rpc_user: 'bitcoinrpc',
      zmq_block_port: 28332,
      zmq_tx_port: 28333,
    },
  },
  {
    args: {},
    description: 'A failure to start the container is returned',
    docker: {fail: {creates: [image]}},
    error: [503, 'UnexpectedErrorCreatingDockerContainer'],
  },
  {
    args: {},
    description: 'Bitcoin Core that never answers is stopped',
    docker: {daemons: {}},
    error: [503, 'ConnectionToBitcoindRpcServiceFailed'],
  },
];

tests.forEach(({args, description, docker, error, expected}) => {
  return test(description, async t => {
    const fake = await startDocker(docker);

    t.after(fake.kill);

    const run = () => spawn({args, fake});

    if (!!error) {
      await rejects(fastForward({run, context: t}), error);
    } else {
      deepEqual(await run(), expected);
    }

    // Nothing is left running
    return deepEqual(running(fake.containers), []);
  });
});

test('Bitcoin Core started with data of another has its blocks', async t => {
  const fake = await startDocker({});

  t.after(fake.kill);

  const kept = await method({is_kept: true, network: 'network'});

  await generateToAddress({
    address: 'address',
    count: 2,
    pass: kept.rpc_pass,
    port: kept.rpc_port,
    user: kept.rpc_user,
  });

  await kept.stop({});

  const {tar} = await kept.get_data({});

  await kept.kill({});

  const restored = await method({data: tar});

  const {blocks} = await getBlockchainInfo({
    pass: restored.rpc_pass,
    port: restored.rpc_port,
    user: restored.rpc_user,
  });

  await restored.kill({});

  const [first] = fake.containers;

  deepEqual({
    blocks,
    auto_remove: first.HostConfig.AutoRemove,
    host: kept.host,
    network: first.HostConfig.NetworkMode,
  },
  {auto_remove: false, blocks: 3, host: '172.17.0.2', network: 'network'});

  return deepEqual(running(fake.containers), []);
});

test('A Bitcoin Core version picked in the environment is used', async t => {
  const versioned = `${image.split(':')[0]}:29.0`;

  const fake = await startDocker({
    daemons: {[versioned]: bitcoindDaemon({started: []})},
    images: [versioned],
  });

  t.after(async () => {
    delete process.env.DOCKER_BITCOIND_VERSION;

    return await fake.kill();
  });

  process.env.DOCKER_BITCOIND_VERSION = '29.0';

  const {kill} = await method({});

  await kill({});

  return deepEqual(fake.containers.map(n => n.Image), [versioned]);
});
