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

- setupChannel: Create a channel between lnds
- spawnBitcoindDocker: Run a Bitcoin Core container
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

- `DOCKER_LND_VERSION`: set this to use a custom LND docker image
- `DOCKER_LOOP_SERVER_VERSION`: set this to use a custom Loop server image

Example:

```shell
export DOCKER_LND_VERSION="v0.14.0-beta"
```

A list of available tags can be found here:
https://hub.docker.com/r/lightninglabs/lnd/tags
https://hub.docker.com/r/lightninglabs/loopserver/tags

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
      [p2p_port]: <P2P Port Number>
      [rpc_port]: <RPC Port Number>
      [zmq_block_port]: <ZMQ Blocks Port Number>
      [zmq_tx_port]: <ZMQ Transactions Port Number>
    }

    @returns via cbk or Promise
    {
      host: <Host String>
      kill: ({}, [cbk]) => <Kill Promise>
      rpc_pass: <RPC Password String>
      rpc_port: <RPC Port Number>
      rpc_user: <RPC Username String>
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

## `spawnLightningCluster`

Spawn a cluster of nodes

When a channel capacity is specified, each node opens a channel of that size
to the next node, so the nodes form a line: A -> B -> C

    {
      [capacity]: <Channel Capacity Tokens Number>
      [lnd_configuration]: [<LND Configuration Argument String>]
      [size]: <Total Lightning Nodes Number>
    }

    @returns via cbk or Promise
    {
      channels: [{
        from: <Opening Node Index Number>
        id: <Standard Format Channel Id String>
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

## `spawnLightningDocker`

Spawn an LND Docker

Ports are optional. When RPC or tower ports are not specified, Docker picks
free host ports for them. Other ports that are not specified are only
reachable over the Docker network.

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

    {
      bitcoind_rpc_host: <Bitcoin Core RPC Host String>
      bitcoind_rpc_pass: <Bitcoin Core RPC Password String>
      bitcoind_rpc_port: <Bitcoin Core RPC Port Number>
      bitcoind_rpc_user: <Bitcoin Core RPC Username String>
      [bitcoind_zmq_block_port]: <Bitcoin Core ZMQ Block Port Number>
      [bitcoind_zmq_tx_port]: <Bitcoin Core ZMQ Transaction Port Number>
      [configuration]: [<LND Configuration Argument String>]
      [p2p_port]: <LND Peer to Peer Listen Port Number>
      [rpc_port]: <LND RPC Port Number>
      [tower_port]: <LND Tower Port Number>
      [seed]: <Mnemonic Seed String>
    }

    @returns via cbk or Promise
    {
      cert: <LND Base64 Serialized TLS Cert Base64 String>
      kill: ({}, [cbk]) => <Kill LND Docker Promise>
      macaroon: <LND Hex Serialized Macaroon String>
      public_key: <LND Public Key Hex String>
      socket: <LND RPC Host:Port Network Address String>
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
