const {deepEqual} = require('node:assert').strict;
const {rejects} = require('node:assert').strict;
const test = require('node:test');

const bitcoindDaemon = require('./../docker/bitcoind_daemon');
const callEclairApi = require('./../../eclair/call_eclair_api');
const {dockerEclairBitcoindImage} = require('./../../eclair/constants');
const {dockerEclairImage} = require('./../../eclair/constants');
const eclairDaemon = require('./../docker/eclair_daemon');
const fakeDocker = require('./../docker/fake_docker');
const fastForward = require('./../docker/fast_forward');
const {generateAddress} = require('./../../eclair/constants');
const {hashAt} = require('./../bitcoinrpc/fake_bitcoind');
const method = require('./../../eclair/spawn_eclair_docker');

const hidePasswords = n => n.replace(/(password = )".*"/g, '$1"*"');
const isAuth = arg => arg.startsWith('--rpcauth=');
const otherChainImage = 'bitcoin/bitcoin:31.3';
const otherImage = 'polarlightning/eclair:0.12.0';
const publicKey = Buffer.alloc(33, 2).toString('hex');
const running = containers => containers.filter(n => !n.is_removed);

// Tests use the default versions, whatever is set for the shell
delete process.env.DOCKER_ECLAIR_BITCOIND_VERSION;
delete process.env.DOCKER_ECLAIR_VERSION;

// The configuration Eclair is started with, other than its passwords
const config = [
  'eclair.api.binding-ip = "0.0.0.0"',
  'eclair.api.enabled = true',
  'eclair.api.password = "*"',
  'eclair.api.port = 8080',
  'eclair.bitcoind.host = "172.17.0.2"',
  'eclair.bitcoind.rpcpassword = "*"',
  'eclair.bitcoind.rpcport = 18443',
  'eclair.bitcoind.rpcuser = "bitcoinrpc"',
  'eclair.bitcoind.zmqblock = "tcp://172.17.0.2:28334"',
  'eclair.bitcoind.zmqtx = "tcp://172.17.0.2:28333"',
  'eclair.chain = "regtest"',
  'eclair.channel.channel-update.balance-thresholds = []',
];

// Spawn Eclair with Bitcoin Core, use the pair, describe it, then stop it
const spawn = async args => {
  const res = await method(args.args);

  const [chain, eclair] = args.fake.containers;
  const [bitcoind] = args.bitcoinds;
  const [node] = args.eclairs;

  // The Eclair API is reached with the password Eclair is configured with
  const address = await res.request({method: 'getnewaddress'});

  await res.add_chain_peer({socket: '172.17.0.9'});

  const generated = await res.generate({address, count: 2});

  // Errors from the API are returned
  const [unknown] = await res.request({method: 'unknown'}).catch(n => [n]);

  // Eclair refuses another password
  const [refused] = await callEclairApi({
    method: 'getinfo',
    pass: 'pass',
    port: eclair.ports['8080/tcp'],
  })
  .catch(n => [n]);

  await res.kill({});

  return {
    generated,
    chain_cmd: chain.Cmd.filter(n => !isAuth(n)),
    chain_image: chain.Image,
    chain_peers: bitcoind.peers,
    chain_socket: res.chain_socket,
    config: hidePasswords(node.config),
    eclair_cmd: eclair.Cmd,
    image: eclair.Image,
    ln_socket: res.ln_socket,
    mined_to: bitcoind.addresses,
    public_key: res.public_key,
    refused: refused[2].status,
    unknown: unknown[2].error,
    wallets: bitcoind.wallets,
  };
};

// Start a fake Docker that runs a fake bitcoind and a fake Eclair
const startDocker = async args => {
  const bitcoinds = [];
  const eclairs = [];

  const bitcoind = bitcoindDaemon({...args.bitcoind, started: bitcoinds});

  const eclair = eclairDaemon({
    ...args.eclair,
    public_key: publicKey,
    started: eclairs,
  });

  const fake = await fakeDocker({
    daemons: {
      [dockerEclairBitcoindImage]: bitcoind,
      [dockerEclairImage]: eclair,
      [otherChainImage]: bitcoind,
      [otherImage]: eclair,
    },
    images: [dockerEclairBitcoindImage, dockerEclairImage],
    ...args.docker,
  });

  return {bitcoinds, eclairs, fake};
};

// What a started pair looks like
const makeExpected = overrides => ({
  chain_cmd: [
    '--disablewallet=0',
    '--listen=1',
    '--persistmempool=false',
    '--printtoconsole',
    '--regtest',
    '--rpcallowip=0.0.0.0/0',
    '--rpcbind=0.0.0.0',
    '--server',
    '--txindex',
    '--zmqpubrawblock=tcp://*:28332',
    '--zmqpubrawtx=tcp://*:28333',
    '--zmqpubhashblock=tcp://*:28334',
  ],
  chain_image: dockerEclairBitcoindImage,
  chain_peers: ['172.17.0.9'],
  chain_socket: '172.17.0.2',
  config: `${config.join('\n')}\n`,
  eclair_cmd: ['polar-eclair', '--datadir=/home/eclair/.eclair'],
  generated: [hashAt(3), hashAt(4)],
  image: dockerEclairImage,
  ln_socket: '172.17.0.3:9735',
  mined_to: ['genesis', generateAddress, 'address', 'address'],
  public_key: publicKey,
  refused: 401,
  unknown: {error: 'Unknown method'},
  wallets: ['eclair'],
  ...overrides,
});

const tests = [
  {
    args: {},
    description: 'Eclair is started with Bitcoin Core and controlled',
    expected: makeExpected({}),
  },
  {
    args: {configuration: ['eclair.features.keysend = optional']},
    description: 'Configuration lines are added to the Eclair configuration',
    expected: makeExpected({
      config: `${config.join('\n')}\neclair.features.keysend = optional\n`,
    }),
  },
  {
    args: {},
    description: 'The versions to run are picked through the environment',
    expected: makeExpected({chain_image: otherChainImage, image: otherImage}),
    versions: {chain: '31.3', eclair: '0.12.0'},
  },
  {
    args: {},
    bitcoind: {is_refusing_wallets: true},
    description: 'A failure to create the wallet is returned',
    error: [503, 'UnexpectedErrorFromRpcCommand'],
  },
  {
    args: {},
    bitcoind: {generate: 'error'},
    description: 'A failure to generate a block is returned',
    error: [503, 'UnexpectedErrorFromRpcCommand'],
  },
  {
    args: {},
    description: 'A failure to start Eclair is returned',
    docker: {fail: {creates: [dockerEclairImage]}},
    error: [503, 'UnexpectedErrorCreatingDockerContainer'],
  },
  {
    args: {},
    description: 'Eclair that never answers is stopped',
    eclair: {is_silent: true},
    error: [503, 'FailedToGetResponseFromEclairApi'],
  },
];

tests.forEach(({
  args,
  bitcoind,
  description,
  docker,
  eclair,
  error,
  expected,
  versions,
}) =>
{
  return test(description, async t => {
    const started = await startDocker({bitcoind, docker, eclair});

    t.after(started.fake.kill);

    // Pick the versions through the environment, as a user would
    if (!!versions) {
      process.env.DOCKER_ECLAIR_BITCOIND_VERSION = versions.chain;
      process.env.DOCKER_ECLAIR_VERSION = versions.eclair;

      t.after(() => {
        delete process.env.DOCKER_ECLAIR_BITCOIND_VERSION;
        delete process.env.DOCKER_ECLAIR_VERSION;
      });
    }

    const run = () => spawn({...started, args});

    if (!!error) {
      await rejects(fastForward({run, context: t}), err => {
        deepEqual(err.slice(0, 2), error);

        return true;
      });
    } else {
      deepEqual(await run(), expected);
    }

    // Nothing is left running
    return deepEqual(running(started.fake.containers), []);
  });
});
