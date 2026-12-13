const {connect} = require('node:http2');
const {deepEqual} = require('node:assert').strict;
const {rejects} = require('node:assert').strict;
const {Server} = require('node:tls');
const test = require('node:test');

const bitcoindDaemon = require('./../docker/bitcoind_daemon');
const {dockerBitcoindImage} = require('./../../bitcoind/constants');
const {dockerLoopServerImage} = require('./../../loop/constants');
const fakeDocker = require('./../docker/fake_docker');
const fastForward = require('./../docker/fast_forward');
const {getBlockchainInfo} = require('./../../bitcoinrpc');
const loopServerDaemon = require('./../docker/loop_server_daemon');
const method = require('./../../loop/spawn_loop_server_docker');

const binding = port => [{HostIp: '127.0.0.1', HostPort: port}];
const cert = Buffer.from('-----BEGIN CERTIFICATE-----\nlnd\n');
const certPath = '/root/.lnd/tls.cert';
const flag = (cmd, k) => cmd.find(n => n.startsWith(k)).slice(k.length);
const isPass = arg => arg.startsWith('--bitcoin.password=');
const macaroon = Buffer.from('0201036c6e64', 'hex');
const macaroonPath = '/root/.lnd/admin.macaroon';
const never = Infinity;
const running = containers => containers.filter(n => !n.is_removed);
const version = 'v0.1.0';
const versioned = `lightninglabs/loopserver:${version}`;

// Arguments for a Loop server backed by an LND
const lnd = {
  chain_socket: '172.17.0.8',
  lnd_cert: cert.toString('base64'),
  lnd_docker_host: '172.17.0.9',
  lnd_macaroon: macaroon.toString('hex'),
};

delete process.env.DOCKER_BITCOIND_VERSION;
delete process.env.DOCKER_LOOP_SERVER_VERSION;

// The files copied into the container: the LND cert and admin macaroon
const copied = {[certPath]: cert, [macaroonPath]: macaroon};

// Make a gRPC style request and get the gRPC status that is answered
const grpcStatus = args => new Promise((resolve, reject) => {
  const scheme = !args.ca ? 'http' : 'https';
  const session = connect(`${scheme}://${args.socket}`, {ca: args.ca});

  session.once('error', reject);

  const req = session.request({':method': 'POST', ':path': '/a.B/C'});

  req.once('response', headers => {
    session.close();

    return resolve(headers['grpc-status']);
  });

  return req.end();
});

// What a started Loop server looks like
const makeExpected = overrides => ({
  arguments: [
    'daemon',
    '--bitcoin.host=172.17.0.2:18443',
    '--bitcoin.user=bitcoinrpc',
    '--insecure',
    '--lnd.host=172.17.0.9:10009',
    `--lnd.macaroonpath=${macaroonPath}`,
    `--lnd.tlspath=${certPath}`,
    '--maxamt=5000000',
  ],
  bindings: {'11009/tcp': binding('')},
  chain_login: 1,
  chain_peers: ['172.17.0.8'],
  files: copied,
  image: dockerLoopServerImage,
  plain_status: '12',
  socket_hosts: ['127.0.0.1', 'localhost'],
  tls_status: '12',
  ...overrides,
});

// Spawn a Loop server, use it over both sockets, describe it, then stop it
const spawn = async args => {
  const res = await method(args.args);

  const [chain, container] = args.fake.containers;
  const [bitcoind] = args.bitcoinds;

  // The Loop server logs in to its own Bitcoin Core
  const login = await getBlockchainInfo({
    pass: flag(container.Cmd, '--bitcoin.password='),
    port: chain.ports['18443/tcp'],
    user: flag(container.Cmd, '--bitcoin.user='),
  });

  const ca = Buffer.from(res.cert, 'base64');

  const plainStatus = await grpcStatus({socket: res.socket});
  const tlsStatus = await grpcStatus({ca, socket: res.tls_socket});

  await res.kill({});

  return {
    arguments: container.Cmd.filter(n => !isPass(n)),
    bindings: container.HostConfig.PortBindings,
    chain_login: login.blocks,
    chain_peers: bitcoind.peers,
    files: container.files,
    image: container.Image,
    plain_status: plainStatus,
    socket_hosts: [res.socket, res.tls_socket].map(n => n.split(':')[0]),
    tls_status: tlsStatus,
  };
};

// Start a fake Docker that runs a fake bitcoind and a fake Loop server
const startDocker = args => {
  const bitcoinds = [];
  const loopImage = args.image || dockerLoopServerImage;

  const daemon = loopServerDaemon({...args.loop});

  // Without a Loop server daemon, the Loop server never answers
  const loopDaemons = args.loop === null ? {} : {[loopImage]: daemon};

  return fakeDocker({
    daemons: {
      [dockerBitcoindImage]: bitcoindDaemon({
        ...args.bitcoind,
        started: bitcoinds,
      }),
      ...loopDaemons,
    },
    images: [dockerBitcoindImage, loopImage],
    ...args.docker,
  })
  .then(fake => ({bitcoinds, fake}));
};

// Make TLS servers fail to listen, the way a port that is in use fails
const failListening = args => {
  return args.context.mock.method(Server.prototype, 'listen', function () {
    process.nextTick(() => this.emit('error', new Error('EADDRINUSE')));

    return this;
  });
};

// Spawn a Loop server in a fake Docker, then check nothing is left running
const spawnInDocker = async args => {
  const {bitcoinds, fake} = await startDocker({
    bitcoind: args.bitcoind,
    docker: args.docker,
    image: args.image,
    loop: args.loop,
  });

  // Pick the Loop server version through the environment, as a user would
  if (!!args.version) {
    process.env.DOCKER_LOOP_SERVER_VERSION = args.version;

    args.context.after(() => delete process.env.DOCKER_LOOP_SERVER_VERSION);
  }

  args.context.after(fake.kill);

  // The TLS proxy fails to start when TLS servers cannot listen
  if (!!args.is_failing_proxy) {
    failListening({context: args.context});
  }

  const run = () => spawn({bitcoinds, fake, args: args.args});

  try {
    return await fastForward({run, context: args.context});
  } finally {
    deepEqual(running(fake.containers), [], 'Nothing is left running');
  }
};

const tests = [
  {
    args: lnd,
    description: 'A Loop server is started with its own chain and LND details',
    expected: makeExpected({}),
  },
  {
    args: lnd,
    description: 'A Loop server without the health service is started',
    expected: makeExpected({}),
    loop: {is_without_health: true},
  },
  {
    args: {...lnd, rpc_port: 11009},
    description: 'A Loop server is started with a given RPC port',
    expected: makeExpected({bindings: {'11009/tcp': binding('11009')}}),
  },
  {
    args: lnd,
    description: 'A Loop server version picked in the environment is used',
    expected: makeExpected({image: versioned}),
    image: versioned,
    version,
  },
  {
    args: lnd,
    bitcoind: {unadvertised_calls: 2},
    description: 'The chain is waited on until the LND chain gives its height',
    expected: makeExpected({}),
  },
  {
    args: lnd,
    description: 'A Loop server that never answers is stopped',
    error: [503, 'FailedToConnectToLoopServer'],
    loop: null,
  },
  {
    args: lnd,
    description: 'A Loop server that closes requests unanswered is stopped',
    error: [
      503,
      'FailedToConnectToLoopServer',
      {err: [503, 'FailedToGetAnswerFromGrpcServer']},
    ],
    loop: {is_silent: true},
  },
  {
    args: lnd,
    bitcoind: {is_refusing_peers: true},
    description: 'A chain that cannot follow the LND chain is stopped',
    error: [503, 'UnexpectedErrorFromRpcCommand'],
  },
  {
    args: lnd,
    bitcoind: {is_unsynced: true},
    description: 'A chain that never has the LND blocks is stopped',
    error: [503, 'ExpectedChainToHaveTheBlocksOfItsPeer'],
  },
  {
    args: lnd,
    bitcoind: {unadvertised_calls: never},
    description: 'A chain whose LND chain never gives its height is stopped',
    error: [503, 'ExpectedPeerToAdvertiseItsChainHeight'],
  },
  {
    args: lnd,
    bitcoind: {is_failing_info: true},
    description: 'A chain that fails to give its blocks is stopped',
    error: [503, 'UnexpectedErrorFromRpcCommand'],
  },
  {
    args: lnd,
    description: 'A chain is stopped when the Loop server cannot start',
    docker: {fail: {creates: [dockerLoopServerImage]}},
    error: [503, 'UnexpectedErrorCreatingDockerContainer'],
  },
  {
    args: lnd,
    description: 'The Loop server is stopped when the TLS proxy cannot start',
    error: [503, 'FailedToStartTlsProxy'],
    is_failing_proxy: true,
  },
  {
    args: {...lnd, lnd_cert: 'not-base64'},
    description: 'An LND cert is expected to be base64',
    error: [400, 'ExpectedBase64LndCertToSpawnLoopServerDocker'],
  },
  {
    args: {...lnd, lnd_cert: 1},
    description: 'An LND cert is expected to be a string',
    error: [400, 'ExpectedBase64LndCertToSpawnLoopServerDocker'],
  },
  {
    args: {...lnd, lnd_macaroon: macaroon.toString('base64')},
    description: 'An LND macaroon is expected to be hex',
    error: [400, 'ExpectedHexLndMacaroonToSpawnLoopServerDocker'],
  },
  {
    args: {...lnd, chain_socket: undefined},
    description: 'An LND chain socket is expected',
    error: [400, 'ExpectedChainSocketToSpawnLoopServerDocker'],
  },
  {
    args: {...lnd, lnd_cert: undefined},
    description: 'An LND cert is expected',
    error: [400, 'ExpectedLndCertToSpawnLoopServerDocker'],
  },
  {
    args: {...lnd, lnd_docker_host: undefined},
    description: 'An LND Docker host is expected',
    error: [400, 'ExpectedLndDockerHostToSpawnLoopServerDocker'],
  },
  {
    args: {...lnd, lnd_macaroon: undefined},
    description: 'An LND macaroon is expected',
    error: [400, 'ExpectedLndMacaroonToSpawnLoopServerDocker'],
  },
];

tests.forEach(({description, error, expected, ...setup}) => {
  return test(description, async t => {
    const run = () => spawnInDocker({...setup, context: t});

    if (!!error) {
      return await rejects(run(), error);
    }

    return deepEqual(await run(), expected);
  });
});
