const asyncAuto = require('async/auto');
const asyncify = require('async/asyncify');
const asyncRetry = require('async/retry');
const {authenticatedLndGrpc} = require('lightning');
const {getWalletInfo} = require('lightning/lnd_methods');
const {returnResult} = require('asyncjs-util');
const {unauthenticatedLndGrpc} = require('lightning');

const {dockerLndImage} = require('./constants');
const {spawnDockerImage} = require('./../docker');

const imageName = ver => !!ver ? `lightninglabs/lnd:${ver}` : dockerLndImage;
const interval = 100;
const join = n => n.join('');
const localSocket = port => `localhost:${port}`; // grpc-js warns on IP names
const macaroonPath = '/root/.lnd/data/chain/bitcoin/regtest/admin.macaroon';
const p2pPort = '9735/tcp';
const rpcPort = '10009/tcp';
const times = 500;
const tlsCertPath = '/root/.lnd/tls.cert';
const towerPort = '9911/tcp';

/** Spawn a new Docker image running LND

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
    kill: ({}, [cbk]) => <Kill LND Dockers Promise>
    macaroon: <LND Hex Serialized Macaroon String>
    public_key: <LND Public Key Hex String>
    socket: <LND RPC Host:Port Network Address String>
    tower_socket: <LND Tower Socket Host:Port Network Address String>
  }
*/
module.exports = (args, cbk) => {
  return new Promise((resolve, reject) => {
    return asyncAuto({
      // Check arguments
      validate: cbk => {
        if (!args.bitcoind_rpc_pass) {
          return cbk([400, 'ExpectedBitcoinCoreRpcPasswordToSpawnLndDocker']);
        }

        if (!args.bitcoind_rpc_port) {
          return cbk([400, 'ExpectedBitcoinCoreRpcPortToSpawnLndDocker']);
        }

        if (!args.bitcoind_rpc_user) {
          return cbk([400, 'ExpectedBitcoinCoreRpcUserToSpawnLndDocker']);
        }

        return cbk();
      },

      // Spin up the docker image
      spawnDocker: ['validate', ({}, cbk) => {
        const chainHost = args.bitcoind_rpc_host;
        const zmqBlockPort = args.bitcoind_zmq_block_port;
        const zmqTxPort = args.bitcoind_zmq_tx_port;

        const arguments = [
          '--accept-keysend',
          '--allow-circular-route',
          '--autopilot.heuristic=externalscore:0.5',
          '--autopilot.heuristic=preferential:0.5',
          '--bitcoin.active',
          '--bitcoin.minhtlc=1000',
          '--bitcoin.node=bitcoind',
          '--bitcoin.regtest',
          '--bitcoin.timelockdelta=40',
          `--bitcoind.rpchost=${chainHost}:${args.bitcoind_rpc_port}`,
          `--bitcoind.rpcpass=${args.bitcoind_rpc_pass}`,
          `--bitcoind.rpcuser=${args.bitcoind_rpc_user}`,
          '--debuglevel=trace',
          `--externalip=127.0.0.1:9735`,
          '--historicalsyncinterval=1s',
          `--listen=0.0.0.0:9735`,
          '--nobootstrap',
          `--rpclisten=0.0.0.0:10009`,
          '--trickledelay=1',
          '--unsafe-disconnect',
          '--watchtower.externalip', `127.0.0.1:9911`,
          '--watchtower.listen', `127.0.0.1:9911`,
        ];

        if (!!zmqBlockPort) {
          arguments.push(join([
            '--bitcoind.zmqpubrawblock=tcp://',
            chainHost,
            ':',
            zmqBlockPort,
          ]));

          arguments.push(join([
            '--bitcoind.zmqpubrawtx=tcp://',
            chainHost,
            ':',
            zmqTxPort
          ]));
        } else {
          arguments.push('--bitcoind.rpcpolling');
          arguments.push('--bitcoind.blockpollinginterval=1s');
          arguments.push('--bitcoind.txpollinginterval=1s');
        }

        // Docker picks free host ports for RPC and tower when not specified
        const ports = {
          [rpcPort]: args.rpc_port,
          [towerPort]: args.tower_port,
        };

        // Peers connect over the Docker network unless a p2p port is specified
        if (!!args.p2p_port) {
          ports[p2pPort] = args.p2p_port;
        }

        return spawnDockerImage({
          ports,
          arguments: arguments.concat(args.configuration || []),
          image: imageName(process.env.DOCKER_LND_VERSION),
        },
        cbk);
      }],

      // Get the certificate out of the docker image
      getCertificate: ['spawnDocker', ({spawnDocker}, cbk) => {
        return asyncRetry({interval, times}, cbk => {
          return spawnDocker.getFile({path: tlsCertPath}, cbk);
        },
        cbk);
      }],

      // Connect to the wallet unlocker, which throws for bad details
      unauthenticated: [
        'getCertificate',
        'spawnDocker',
        asyncify(({getCertificate, spawnDocker}) =>
      {
        return unauthenticatedLndGrpc({
          cert: getCertificate.file.toString('hex'),
          socket: localSocket(spawnDocker.ports[rpcPort]),
        }).lnd;
      })],

      // Create a wallet for the LND
      createWallet: ['unauthenticated', ({unauthenticated}, cbk) => {
        return asyncRetry({interval, times}, cbk => {
          return unauthenticated.unlocker.genSeed({}, (err, res) => {
            if (!!err) {
              return cbk([503, 'UnexpectedErrorGeneratingSeed', {err}]);
            }

            const seed = res.cipher_seed_mnemonic.join(' ');

            unauthenticated.unlocker.initWallet({
              cipher_seed_mnemonic: (args.seed || seed).split(' '),
              wallet_password: Buffer.from('password', 'utf8'),
            },
            (err, res) => {
              if (!!err) {
                return cbk([503, 'UnexpectedErrorInitializingWallet', {err}]);
              }

              return cbk(null, res.admin_macaroon);
            });
          });
        },
        cbk);
      }],

      // Connect with the wallet macaroon, which throws for bad details
      authenticated: [
        'createWallet',
        'getCertificate',
        'spawnDocker',
        asyncify(({createWallet, getCertificate, spawnDocker}) =>
      {
        return authenticatedLndGrpc({
          cert: getCertificate.file.toString('hex'),
          macaroon: createWallet.toString('hex'),
          socket: localSocket(spawnDocker.ports[rpcPort]),
        }).lnd;
      })],

      // Wait for gRPC to respond
      waitForRpc: ['authenticated', ({authenticated}, cbk) => {
        return asyncRetry({interval, times}, cbk => {
          return getWalletInfo({lnd: authenticated}, cbk);
        },
        cbk);
      }],

      // LND fully spawned
      spawned: [
        'createWallet',
        'getCertificate',
        'spawnDocker',
        'waitForRpc',
        ({createWallet, getCertificate, spawnDocker, waitForRpc}, cbk) =>
      {
        return cbk(null, {
          cert: getCertificate.file.toString('base64'),
          host: spawnDocker.host,
          kill: spawnDocker.kill,
          macaroon: createWallet.toString('hex'),
          public_key: waitForRpc.public_key,
          socket: localSocket(spawnDocker.ports[rpcPort]),
          tower_socket: localSocket(spawnDocker.ports[towerPort]),
        });
      }],
    },
    (err, res) => {
      // Stop the container when LND does not start so it is not left running
      if (!!err && !!res && !!res.spawnDocker) {
        return res.spawnDocker.kill({}, () => {
          return returnResult({reject, resolve}, cbk)(err);
        });
      }

      return returnResult({reject, resolve, of: 'spawned'}, cbk)(err, res);
    });
  });
};
