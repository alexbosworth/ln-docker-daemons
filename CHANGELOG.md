# Versions

## 9.4.0

- Change default LND version to v0.22.0-beta
- `prepareLightningClusters`: Add `log` to say when building the lowscrypt
    LND image starts, which takes a few minutes
- Update `lightning` dependency to 16.0.0

## 9.3.0

- `spawnLightningCluster`, `spawnLightningDocker`: `generate` waits for LND to
    sync to the new blocks, so LND 0.22 can make transactions right after
- `spawnLndDocker`: Add `lnd` to return the authenticated LND API object

## 9.2.1

- Update `lightning` dependency to 15.0.1

## 9.2.0

- Change default Bitcoin Core version to 32.1, from the `bitcoin/bitcoin`
    image
- Change default Eclair Bitcoin Core version to 32.1, from the
    `bitcoin/bitcoin` image
- Change default LND version to v0.21.8-beta
- `prepareLightningClusters`: Add `channels` to cluster specs
- `prepareLightningClusters`: Add `is_lowscrypt` to make template wallets
    that unlock quickly, with an LND image built locally once
- `spawnLightningCluster`: Add `channels` to open each channel with its own
    capacity, tokens given to the partner and privacy
- `spawnLightningCluster`: Add `capacity`, `give_tokens` and `is_private` to
    returned `channels`
- `spawnLndDocker`: Add `image` to run another LND image
- Add `DOCKER_BITCOIND_VERSION` to use another `bitcoin/bitcoin` tag
- `DOCKER_ECLAIR_BITCOIND_VERSION`: Change to a `bitcoin/bitcoin` tag
- Add `LN_DOCKER_DAEMONS_LOWSCRYPT` for the test runner hooks to make
    template wallets that unlock quickly
- Update `lightning` dependency to 15.0.0

## 9.1.0

- `cleanUpLightningClusters`: Add method to remove cluster templates and the
    containers and networks left over from the test run
- `prepareLightningClusters`: Add method to build cluster templates once, so
    `spawnLightningCluster` restores them instead of making new clusters
- `spawnBitcoindDocker`: Add `configuration`, `image` and `is_wallet_enabled`
    to pass more arguments, run another image and use the wallet
- `spawnBitcoindDocker`: Add `data`, `is_kept` and `network` to start from
    saved data, keep the container and join a Docker network
- `spawnBitcoindDocker`: Add `get_data` and `stop` to stop gracefully and
    save the data directory
- `spawnEclairDocker`: Add method to run a regtest Eclair with its own Bitcoin
    Core, to test paying and receiving BOLT12 offers
- `spawnLightningCluster`: Open channels at the same time after mining once,
    so clusters with channels start faster
- `spawnLndDocker`: Add `data`, `is_kept` and `network` to start from saved
    data, keep the container and join a Docker network
- `spawnLndDocker`: Add `get_data` and `stop` to stop gracefully and save the
    data directory
- Add `cluster/global_setup.js` for `node --test --test-global-setup` and
    `cluster/run_tests.js` for running `node:test` files on Node.js 22
- Update `lightning` dependency to 14.1.0

## 9.0.0

- `spawnLightningDocker`: Add `docker_host` to reach LND from other containers
- `spawnLoopServerDocker`: Add method to run a regtest Loop server
- Update `lightning` dependency to 14.0.0

### Breaking Changes

- Container ports are published on `127.0.0.1` only, not on every network
    interface. On Docker Engine before 28.0.0, other hosts on the same network
    segment can still reach ports published on `127.0.0.1`
- Container ports no longer answer on IPv6 `::1`, so clients that resolve
    `localhost` to `::1` need to fall back to `127.0.0.1` to use the returned
    `localhost` sockets

## 8.1.4

- Change default LND version to v0.21.5-beta

## 8.1.3

- Change default LND version to v0.21.4-beta
- `spawnLightningCluster`: Add `capacity` to open channels between nodes

## 8.0.5

- Change default LND version to v0.21.3-beta

## 8.0.4

- Change default LND version to v0.21.2-beta

## 8.0.3

- Change default LND version to v0.21.1-beta

## 8.0.2

- Change default LND version to v0.21.0-beta

## 8.0.0

- Require node.js v22+

## 7.0.2

- Change default LND version to v0.20.1-beta

### Breaking Changes

- Require node.js v20+

## 6.0.28

- Change default LND version to v0.20.0-beta

## 6.0.27

- Change default LND version to v0.19.3-beta

## 6.0.26

- Change default LND version to v0.18.5-beta

## 6.0.23

- Change default LND version to v0.18.2-beta

## 6.0.20

- Change default LND version to v0.18.1-beta

## 6.0.19

- Change default LND version to v0.18.0-beta

## 6.0.16

- Change default LND version to v0.17.5-beta

## 6.0.13

- Change default LND version to v0.17.4-beta

## 6.0.9

- Change default LND version to v0.17.1-beta

## 6.0.3

- Change default Bitcoin Core version to 23.0

## 6.0.1

- Change default LND version to v0.17.0-beta

### Breaking Changes

- node.js 16 is no longer supported, minimum node.js version is 18

## 5.1.3

- Change default LND version to v0.16.4-beta

## 5.1.0

- `setupChannel`: add `is_private` to setup a private channel

## 5.0.7

- Change default LND version to v0.16.3-beta

## 5.0.4

- Change default LND version to v0.16.2-beta

## 5.0.1

- Change default LND version to v0.16.1-beta

## 5.0.0

### Breaking Changes

- node.js 14 is no longer supported, minimum node.js version is 16

## 4.1.4

- Change default LND version to v0.16.0-beta

## 4.1.2

- `spawnLndDocker`: Add method to spawn an LND docker

## 4.0.4

- `spawnLightningCluster`: Return `tower` for the watchtower server socket
- `spawnLightningDocker`: Add `tower_port` to specify watchtower server port
- `spawnLightningDocker`: Return `tower_socket` for the watchtower socket

### Breaking Changes

- `spawnLightningDocker`: `tower_port` is now a required argument

## 3.1.6

- Change default LND version to v0.15.5-beta

## 3.1.5

- Change default LND version to v0.15.4-beta

## 3.1.3

- Change default LND version to v0.15.3-beta

## 3.1.1

- Change default LND version to v0.15.2-beta

## 3.1.0

- `spawnLightningDocker`: Add argument `seed` to use a predetermined seed

## 3.0.1

- `spawnLightningCluster`: Add `rpc` for custom macaroon rpc connections

### Breaking Changes

- Versions of node.js before 14 are no longer supported

## 2.3.6

- Change default LND version to v0.15.1-beta

## 2.3.5

- Change default LND version to v0.15.0-beta

## 2.3.1

- `setupChannel`: Add method to setup a channel between LND nodes

## 2.2.12

- Change default LND version to v0.14.3-beta

## 2.2.8

- Change default LND version to v0.14.2-beta

## 2.2.3

- Change Bitcoin Core version to 22.0

## 2.2.2

- Change default LND version to v0.14.1-beta

## 2.2.1

- `spawnLightningCluster`, `spawnLightningDocker`: Add `lnd_configuration` to
    allow specifying additional LND configuration parameters

## 2.1.1

- `DOCKER_LND_VERSION`: add environment variable to control docker lnd image

## 2.0.0

- `spawnLightningCluster`: add `socket` to reveal node LN p2p sockets
- `spawnLightningDocker`: add `add_chain_peer` method to add a chain peer
- `spawnLightningDocker`: add `chain_socket` method for the chain p2p socket
- `spawnLightningDocker`: add `ln_socket` method for the chain p2p socket

### Breaking Changes

- Node 12+ is required

## 1.2.0

- `spawnLightningCluster` add `generate` to generate coins for a node

## 1.1.0

- Add `spawnLightningCluster` to spawn multiple lightning dockers

## 1.0.2

- Update lnd to 0.13.1 and Bitcoin Core to 0.21.1

## 1.0.1

- `spawnBitcoindDocker`: Add method to spawn a Bitcoind Docker image
- `spawnLightningDocker`: Add method to spawn linked Bitcoind and LND images
