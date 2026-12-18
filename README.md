# LN Docker Daemons

Spawn and run LN Docker daemons

Example:

```node
const {authenticatedLndGrpc, getIdentity} = require('ln-service');
const {spawnLightningDocker} = require('ln-docker-daemons');

(async () => {
  // Blocks are mined to a regtest address
  const {cert, kill, macaroon, socket} = await spawnLightningDocker({
    generate_address: '2N8hwP1WmJrFF5QWABn38y63uYLhnJYJYTF',
  });

  const {lnd} = authenticatedLndGrpc({cert, macaroon, socket});

  // Fetch the identity public key of the LND node
  const publicKey = (await getIdentity({lnd})).public_key;

  await kill({});
})();
```

Supported methods:

- cleanUpLightningClusters: Remove cluster templates after a test run
- prepareLightningClusters: Build cluster templates before a test run
- setupChannel: Create a channel between lnds
- spawnBitcoindDocker: Run a Bitcoin Core container
- spawnEclairDocker: Run a regtest Eclair + bitcoind, which can use BOLT12
- spawnLightningCluster: Spin up a group of nodes
- spawnLightningDocker: Run lnd + bitcoind
- spawnLoopServerDocker: Run a regtest Loop server backed by an lnd

Container ports are published on `127.0.0.1` only. LND sockets use the
`localhost` host name, so clients that resolve `localhost` to `::1` need to
fall back to `127.0.0.1`, as gRPC clients and Node.js 22 connections do.

One liner for killing all running Docker containers:

```
docker container kill $(docker ps -q)
```

## Environment Variables

- `DOCKER_BITCOIND_VERSION`: set this to use another `bitcoin/bitcoin` tag
  for Bitcoin Core, like `31.3`
- `DOCKER_ECLAIR_BITCOIND_VERSION`: set this to use another `bitcoin/bitcoin`
  tag for Eclair's Bitcoin Core
- `DOCKER_ECLAIR_VERSION`: set this to use a custom `polarlightning/eclair` tag
- `DOCKER_LND_VERSION`: set this to use a custom LND docker image
- `DOCKER_LOOP_SERVER_VERSION`: set this to use a custom Loop server image
- `LN_DOCKER_DAEMONS_CLUSTERS`: JSON array of cluster shapes for the test
  runner hooks to prepare, like `[{"capacity":1000000,"size":3}]`
- `LN_DOCKER_DAEMONS_LOWSCRYPT`: set this to `1` for the test runner hooks to
  make template wallets that unlock quickly, see `is_lowscrypt`
- `LN_DOCKER_DAEMONS_RUN`: set by `prepareLightningClusters` to label the
  containers and networks made during the run
- `LN_DOCKER_DAEMONS_TEMPLATES`: set by `prepareLightningClusters` to the
  directory of the templates that `spawnLightningCluster` restores

Example:

```shell
export DOCKER_LND_VERSION="v0.14.0-beta"
```

A list of available tags can be found here:
https://hub.docker.com/r/bitcoin/bitcoin/tags
https://hub.docker.com/r/lightninglabs/lnd/tags
https://hub.docker.com/r/polarlightning/eclair/tags
https://hub.docker.com/r/lightninglabs/loopserver/tags

## Faster test suites with cluster templates

A test file that calls `spawnLightningCluster` makes its cluster from
scratch: wallets, blocks and channels. When the test runner prepares a
template of each cluster shape first, every test file restores its own copy
of the template instead, which is quicker. Test files need no changes, and a
test file run on its own still makes its cluster from scratch.

Restored clusters have the same identities, channels and chain each time.
All of the nodes of a restored cluster use one Bitcoin Core chain on a Docker
network of their own, so containers on other networks cannot reach their
sockets. The chain and network go when the cluster or its last node is killed.

On Node.js 24 and later, use the global setup module:

```shell
LN_DOCKER_DAEMONS_CLUSTERS='[{"capacity":1000000,"size":3}]' \
  node --test --test-global-setup=node_modules/ln-docker-daemons/cluster/global_setup.js \
  "test/integration/*.js"
```

On Node.js 22, use the runner script, which wraps `run` from `node:test`:

```shell
LN_DOCKER_DAEMONS_CLUSTERS='[{"capacity":1000000,"size":3}]' \
  node node_modules/ln-docker-daemons/cluster/run_tests.js --concurrency=3 \
  "test/integration/*.js"
```

Other test runners can call `prepareLightningClusters` before the tests start
their processes and `cleanUpLightningClusters` after they finish.

### Template wallets that unlock quickly

Unlocking LND wallets is most of the time a restore takes. Set
`LN_DOCKER_DAEMONS_LOWSCRYPT=1`, or pass `is_lowscrypt` to
`prepareLightningClusters`, to make the template wallets with an LND built
with the `lowscrypt` tag. A wallet keeps the scrypt settings it was made with,
so the release LND that restored clusters run unlocks it quickly.

The first time, the LND image is built locally from the release tag of the
LND image in use, as `ln-docker-daemons/lnd-lowscrypt:<tag>-<hash>`, where
the hash is of the Dockerfile it is built with. That compiles LND, which takes
a few minutes and downloads Go modules. Later runs use the built image. A new
LND version or Dockerfile is built again on first use, and images built
before are left for you to remove.

The `lowscrypt` tag only changes the wallet. LND's macaroon database and seed
use scrypt settings of their own, so unlocking still takes some time.
Wallets made this way are only for tests: their keys are easy to brute force.

Containers and networks made during a prepared run are labeled with the run.
Cleaning up removes any that are left, such as a cluster of a test that threw
before killing it.

During a prepared run, the process and the processes it starts talk to Docker
through a proxy, by `DOCKER_HOST`. The proxy is a socket in a temporary
directory that only the user running the tests can open. Cleaning up first
has the proxy refuse new containers and networks, and waits for Docker to
answer the ones it is making, even for a process that has exited.

The proxy runs in the process that prepared the run, so that process cannot
make Docker calls that block it, like `execSync('docker ...')`, while the run
is active: the call waits for the proxy, which cannot answer. Test files run
in processes of their own, so this only matters for code in that process,
like tests run with `--test-isolation=none`. A clean up that fails, like when
Docker is not running, keeps the run so that cleaning up again removes it, and
no Docker objects are made until it does. Docker reached over SSH cannot be
used with cluster templates.

Only the process that prepared a run cleans it up. A process started during a
run, like a runner inside a test, cannot prepare clusters and leaves the run
alone.

On SIGINT and SIGTERM the runner script stops the test files and cleans up
once their processes have exited. On Node.js 24 the test runner calls the
global teardown when interrupted.

## `cleanUpLightningClusters`

Remove the cluster templates and the Docker objects of the test run

    {}

    @returns via cbk or Promise

## `prepareLightningClusters`

Prepare templates of clusters before tests run, so tests restore them

Spawning a cluster of a prepared shape in this process or in processes it
starts afterwards restores the template instead of making a new cluster.
Clean up before preparing again in the same process. A process started by a
process that prepared clusters cannot prepare clusters itself.

    {
      [is_lowscrypt]: <Make Template Wallets That Unlock Quickly Bool>
      [log]: <Log Line Function> (line) => {}
      specs: [{
        [capacity]: <Capacity of Each Node Pair Channel Tokens Number>
        [channels]: [{
          capacity: <Channel Capacity Tokens Number>
          [give_tokens]: <Tokens to Give to the Partner Number>
          [is_private]: <Channel Is Not Announced to the Network Bool>
        }]
        [lnd_configuration]: [<LND Configuration Argument String>]
        [size]: <Total Lightning Nodes Number>
      }]
    }

    @returns via cbk or Promise
    {
      templates_dir: <Templates Directory Path String>
    }

Example:

```node
const {cleanUpLightningClusters} = require('ln-docker-daemons');
const {prepareLightningClusters} = require('ln-docker-daemons');
const {spawnLightningCluster} = require('ln-docker-daemons');

(async () => {
  await prepareLightningClusters({specs: [{capacity: 1e6, size: 2}]});

  // The cluster is restored from its template
  const {kill} = await spawnLightningCluster({capacity: 1e6, size: 2});

  await kill({});

  await cleanUpLightningClusters({});
})();
```

## `setupChannel`

Setup channel

    {
      [capacity]: <Channel Capacity Tokens Number>
      generate: <Generate Blocks Promise>
      [give_tokens]: <Gift Tokens Number>
      [is_private]: <Is Private Bool>
      lnd: <Authenticated LND API Object>
      [partner_csv_delay]: <Partner CSV Delay Number>
      to: {
        id: <Partner Public Key Hex String>
        socket: <Network Address String>
      }
    }

    @returns via cbk or Promise
    {
      id: <Standard Format Channel Id String>
      transaction_id: <Funding Transaction Id Hex String>
      transaction_vout: <Funding Transaction Output Index Number>
    }

Example:

```node
const {getNetworkInfo} = require('ln-service');
const {setupChannel} = require('ln-docker-daemons');
const {spawnLightningCluster} = require('ln-docker-daemons');

(async () => {
  const {kill, nodes} = await spawnLightningCluster({size: 2});

  const [alice, bob] = nodes;

  await setupChannel({generate: alice.generate, lnd: alice.lnd, to: bob});

  const networkInfo = await getNetworkInfo({lnd: alice.lnd});
  // networkInfo.channel_count now equals 1

  await kill({});
})();
```

## `spawnBitcoindDocker`

Spawn a Bitcoin Core Docker image

Ports that are not specified are not published to the host, except for RPC,
which is published on a free port picked by Docker. ZMQ defaults to ports
28332 and 28333 inside the container.

    {
      [configuration]: [<Additional Bitcoin Core Argument String>]
      [data]: <Data Directory Tar Archive Buffer Object>
      [image]: <Docker Image Name String>
      [is_kept]: <Keep Container After It Stops Bool>
      [is_wallet_enabled]: <Enable Bitcoin Core Wallet Bool>
      [network]: <Docker Network Name String>
      [p2p_port]: <P2P Port Number>
      [rpc_port]: <RPC Port Number>
      [zmq_block_port]: <ZMQ Blocks Port Number>
      [zmq_tx_port]: <ZMQ Transactions Port Number>
    }

    @returns via cbk or Promise
    {
      get_data: ({}, [cbk]) => <Get Data Directory Tar Archive Promise>
      host: <Host String>
      kill: ({}, [cbk]) => <Kill Promise>
      rpc_pass: <RPC Password String>
      rpc_port: <RPC Port Number>
      rpc_user: <RPC Username String>
      stop: ({}, [cbk]) => <Stop Gracefully Promise>
      zmq_block_port: <ZMQ Blocks Port Number>
      zmq_tx_port: <ZMQ Transactions Port Number>
    }

Example:

```node
const {spawnBitcoindDocker} = require('ln-docker-daemons');

(async () => {
  // Launch a Bitcoind Docker image, Docker picks a free port for RPC
  const {kill, rpc_port} = await spawnBitcoindDocker({});

  // Stop the image
  await kill({});
})();
```

## `spawnEclairDocker`

Spawn an Eclair Docker with its own Bitcoin Core Docker, on regtest

The Bitcoin Core wallet funds Eclair, use the Eclair API to get an address.
`request` calls a method of the
[Eclair API](https://acinq.github.io/eclair/), like `createoffer` and
`payoffer` for BOLT12, and returns the parsed JSON response.

`configuration` lines are added to Eclair's `eclair.conf`, like
`eclair.features.keysend = optional`.

The default images are `polarlightning/eclair:0.13.1` with
`bitcoin/bitcoin:32.1`. Eclair 0.13 needs Bitcoin Core 29 or newer.

    {
      [configuration]: [<Eclair Configuration Line String>]
    }

    @returns via cbk or Promise
    {
      add_chain_peer: ({socket}, [cbk]) => <Add Chain Peer Promise>
      chain_socket: <Chain P2P Socket String>
      generate: ({address, [count]}, [cbk]) => <Generate to Address Promise>
      kill: ({}, [cbk]) => <Kill Eclair and Bitcoin Core Promise>
      ln_socket: <LN P2P Socket String>
      public_key: <Identity Public Key Hex String>
      request: ({method, [params]}, [cbk]) => <Eclair API Response Promise>
    }

Example:

```node
const {spawnEclairDocker} = require('ln-docker-daemons');

(async () => {
  const [control, target] = await Promise.all([
    spawnEclairDocker({}),
    spawnEclairDocker({}),
  ]);

  // Put both nodes on the same chain and fund the control node
  await target.add_chain_peer({socket: `${control.chain_socket}:18444`});

  const address = await control.request({method: 'getnewaddress'});

  await control.generate({address, count: 101});

  await control.request({
    method: 'connect',
    params: {uri: `${target.public_key}@${target.ln_socket}`},
  });

  // A low funding fee rate keeps the fee within Eclair's default budget
  await control.request({
    method: 'open',
    params: {
      fundingFeerateSatByte: 1,
      fundingSatoshis: 1000000,
      nodeId: target.public_key,
    },
  });

  // Wait for a channel of a node to reach a state
  const waitFor = async (node, state) => {
    while ((await node.request({method: 'channels'}))[0].state !== state) {
      await new Promise(resolve => setTimeout(resolve, 200));
    }
  };

  // Confirm the funding transaction once it is published
  await waitFor(control, 'WAIT_FOR_DUAL_FUNDING_CONFIRMED');

  // Eclair uses channels with 8 confirmations
  await control.generate({address, count: 8});

  await waitFor(control, 'NORMAL');
  await waitFor(target, 'NORMAL');

  const offer = await target.request({
    method: 'createoffer',
    params: {description: 'description'},
  });

  // Pay the BOLT12 offer
  await control.request({
    method: 'payoffer',
    params: {amountMsat: 100000, blocking: true, offer: offer.encoded},
  });

  await Promise.all([control.kill({}), target.kill({})]);
})();
```

## `spawnLightningCluster`

Spawn a cluster of nodes

Nodes form a line, where node i opens channel i to node i + 1: A -> B -> C.
When a channel capacity is specified, every node but the last opens a public
channel of that size. Alternatively, `channels` sets each channel on its own:
its capacity, tokens to give to the partner and whether it is private. There
can be fewer channels than node pairs, then the last nodes have no channels.

Channels are ready when both of their nodes know the policies of both nodes.
A private channel is only known to its own two nodes.

A node's `generate` resolves once its LND is synced to the new blocks.

When the test runner prepared a template of a cluster of this shape, the
cluster is restored from the template instead of being made from scratch.
Clusters that have the same channels share a template, whether the channels
are given by capacity or one by one.

    {
      [capacity]: <Capacity of Each Node Pair Channel Tokens Number>
      [channels]: [{
        capacity: <Channel Capacity Tokens Number>
        [give_tokens]: <Tokens to Give to the Partner Number>
        [is_private]: <Channel Is Not Announced to the Network Bool>
      }]
      [lnd_configuration]: [<LND Configuration Argument String>]
      [size]: <Total Lightning Nodes Number>
    }

    @returns via cbk or Promise
    {
      channels: [{
        capacity: <Channel Capacity Tokens Number>
        from: <Opening Node Index Number>
        give_tokens: <Tokens Given to the Partner Number>
        id: <Standard Format Channel Id String>
        is_private: <Channel Is Not Announced to the Network Bool>
        to: <Partner Node Index Number>
        transaction_id: <Funding Transaction Id Hex String>
        transaction_vout: <Funding Transaction Output Index Number>
      }]
      kill: <Kill All Nodes Function> ({}) => {}
      nodes: [{
        generate: <Make Block Function> ({address, count}, [cbk]) => {}
        id: <Node Public Key Hex String>
        kill: <Kill Function> ({}, cbk) => {}
        lnd: <Authenticated LND API Object>
        rpc: <RPC Connection Function> ({macaroon}) => {}
        socket: <Node Socket String>
        tower: <LND Tower Socket Host:Port Network Address String>
      }]
    }

Example:

```node
const {createChainAddress, getIdentity} = require('lightning');
const {spawnLightningCluster} = require('ln-docker-daemons');

(async () => {
  // Launch a lightning node
  const {nodes} = await spawnLightningCluster({});
  const [{lnd, generate, kill}] = nodes;

  const publicKey = (await getIdentity({lnd})).public_key;

  // Generate some coins for the wallet
  await generate({count: 500});

  // Stop the image
  await kill({});
})();
```

Example with channels:

```node
const {spawnLightningCluster} = require('ln-docker-daemons');

(async () => {
  // Launch three nodes with channels Alice -> Bob -> Carol
  const {channels, kill, nodes} = await spawnLightningCluster({
    capacity: 1e6,
    size: 3,
  });

  const [alice, bob, carol] = nodes;

  // Stop all the nodes
  await kill({});
})();
```

Example with a public channel and a private channel that gives tokens:

```node
const {spawnLightningCluster} = require('ln-docker-daemons');

(async () => {
  // Alice -> Bob is public, Bob -> Carol is private and Carol starts with 1e5
  const {kill} = await spawnLightningCluster({
    channels: [
      {capacity: 1e6},
      {capacity: 1e6, give_tokens: 1e5, is_private: true},
    ],
    size: 3,
  });

  await kill({});
})();
```

## `spawnLightningDocker`

Spawn an LND Docker

Ports are optional. When RPC or tower ports are not specified, Docker picks
free host ports for them. Other ports that are not specified are only
reachable over the Docker network.

`generate` resolves once LND is synced to the new blocks, so LND can make
transactions with the mined funds right away.

    {
      [chain_p2p_port]: <Chain Network P2P Listen Port Number>
      [chain_rpc_port]: <Chain Node RPC Port Number>
      [chain_zmq_block_port]: <Chain Node ZMQ Blocks Port Number>
      [chain_zmq_tx_port]: <Chain Node ZMQ Transactions Port Number>
      generate_address: <Generate Blocks to Address String>
      [lightning_p2p_port]: <Lightning Network P2P Listen Port Number>
      [lightning_rpc_port]: <Lightning Node RPC Port Number>
      [lightning_tower_port]: <Lightning Tower Port Number>
      [lnd_configuration]: [<LND Configuration Argument String>]
      [seed]: <Mnemonic Seed String>
    }

    @returns via cbk or Promise
    {
      add_chain_peer: <Add Peer Function> ({socket}) => {}
      cert: <LND Base64 Serialized TLS Cert>
      chain_socket: <Chain P2P Socket String>
      docker_host: <LND Docker Network Host String>
      generate: ({address, [count]}, [cbk]) => <Generate to Address Promise>
      kill: ({}, [cbk]) => <Kill LND Daemon Promise>
      ln_socket: <LN P2P Socket String>
      macaroon: <LND Hex Serialized Macaroon String>
      public_key: <Identity Public Key Hex String>
      socket: <LND RPC Host:Port Network Address String>
      tower_socket: <LND Tower Socket Host:Port Network Address String>
    }

## `spawnLndDocker`

Spawn a new Docker image running LND

When RPC or tower ports are not specified, Docker picks free host ports for
them. A p2p port that is not specified is not published to the host.

`data` is a data directory saved by `get_data`, the wallet is unlocked with
the password that `spawnLndDocker` gives to the wallets it creates.

    {
      bitcoind_rpc_host: <Bitcoin Core RPC Host String>
      bitcoind_rpc_pass: <Bitcoin Core RPC Password String>
      bitcoind_rpc_port: <Bitcoin Core RPC Port Number>
      bitcoind_rpc_user: <Bitcoin Core RPC Username String>
      [bitcoind_zmq_block_port]: <Bitcoin Core ZMQ Block Port Number>
      [bitcoind_zmq_tx_port]: <Bitcoin Core ZMQ Transaction Port Number>
      [configuration]: [<LND Configuration Argument String>]
      [data]: <Data Directory With Wallet Tar Archive Buffer Object>
      [image]: <LND Docker Image Name String>
      [is_kept]: <Keep Container After It Stops Bool>
      [network]: <Docker Network Name String>
      [p2p_port]: <LND Peer to Peer Listen Port Number>
      [rpc_port]: <LND RPC Port Number>
      [tower_port]: <LND Tower Port Number>
      [seed]: <Mnemonic Seed String>
    }

    @returns via cbk or Promise
    {
      cert: <LND Base64 Serialized TLS Cert Base64 String>
      get_data: ({}, [cbk]) => <Get Data Directory Tar Archive Promise>
      host: <LND Docker Network Host String>
      kill: ({}, [cbk]) => <Kill LND Docker Promise>
      lnd: <Authenticated LND API Object>
      macaroon: <LND Hex Serialized Macaroon String>
      public_key: <LND Public Key Hex String>
      socket: <LND RPC Host:Port Network Address String>
      stop: ({}, [cbk]) => <Stop Gracefully Promise>
      tower_socket: <LND Tower Socket Host:Port Network Address String>
    }

## `spawnLoopServerDocker`

Spawn a Lightning Labs regtest Loop server Docker image, backed by an LND

The Loop server has its own Bitcoin Core, which follows the LND chain by
connecting to `chain_socket`.

The image is `lightninglabs/loopserver:v0.1.1`. Set
`DOCKER_LOOP_SERVER_VERSION` to use a different version.

The Loop server takes gRPC without TLS on `socket`, at `127.0.0.1`. TLS-only
clients can use `tls_socket`, which passes connections on to the server. It
uses the `localhost` host name, and listens on both `127.0.0.1` and `::1`.

When an RPC port is not specified, Docker picks a free host port for it.

    {
      chain_socket: <LND Chain P2P Socket String>
      lnd_cert: <LND Base64 Serialized TLS Cert String>
      lnd_docker_host: <LND Docker Network Host String>
      lnd_macaroon: <LND Admin Macaroon Hex String>
      [rpc_port]: <Loop Server RPC Port Number>
    }

    @returns via cbk or Promise
    {
      cert: <TLS Socket Base64 Serialized TLS Cert String>
      kill: ({}, [cbk]) => <Kill Loop Server Promise>
      socket: <Loop Server RPC Host:Port Network Address String>
      tls_socket: <Loop Server TLS RPC Host:Port Network Address String>
    }

Example:

```node
const {spawnLightningDocker} = require('ln-docker-daemons');
const {spawnLoopServerDocker} = require('ln-docker-daemons');

(async () => {
  // Blocks are mined to a regtest address
  const lnd = await spawnLightningDocker({
    generate_address: '2N8hwP1WmJrFF5QWABn38y63uYLhnJYJYTF',
  });

  // Stop LND even when the Loop server fails to start
  try {
    const loopServer = await spawnLoopServerDocker({
      chain_socket: lnd.chain_socket,
      lnd_cert: lnd.cert,
      lnd_docker_host: lnd.docker_host,
      lnd_macaroon: lnd.macaroon,
    });

    try {
      // Point a Loop client at loopServer.socket, without TLS
    } finally {
      await loopServer.kill({});
    }
  } finally {
    await lnd.kill({});
  }
})();
```
