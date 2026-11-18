const asyncAuto = require('async/auto');
const asyncify = require('async/asyncify');
const {returnResult} = require('asyncjs-util');

const {addPeer} = require('./../bitcoinrpc');
const checkChainSynced = require('./check_chain_synced');
const checkGrpcServer = require('./check_grpc_server');
const {dockerLoopServerImage} = require('./constants');
const {killDockers} = require('./../docker');
const {makeSelfSignedCert} = require('./../tls');
const retryWithin = require('./retry_within');
const {spawnBitcoindDocker} = require('./../bitcoind');
const {spawnDockerImage} = require('./../docker');
const {startTlsProxy} = require('./../tls');

const bitcoindRpcPort = 18443;
const bufferAsBase64 = buffer => Buffer.from(buffer).toString('base64');
const certPath = '/root/.lnd/tls.cert';
const imageName = ver => !!ver ? `lightninglabs/loopserver:${ver}` : null;
const interval = 100;
const isBase64 = n => typeof n === 'string' && /^[a-z0-9+/]+={0,2}$/i.test(n);
const isHex = n => typeof n === 'string' && /^([0-9a-f]{2})+$/i.test(n);
const localSocket = port => `localhost:${port}`; // Proxy is on both loopbacks
const loopbackSocket = port => `127.0.0.1:${port}`; // Where ports are bound
const lndRpcPort = 10009;
const macaroonPath = '/root/.lnd/admin.macaroon';
const termsPath = '/looprpc.SwapServer/LoopOutTerms';
const termsRequest = Buffer.from('0000000002080b', 'hex'); // Protocol v11
const maxSwapTokens = 5e6;
const rpcPort = '11009/tcp';
const waitMs = 1000 * 60;

/** Spawn a Lightning Labs regtest Loop server Docker image, backed by an LND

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
*/
module.exports = (args, cbk) => {
  return new Promise((resolve, reject) => {
    return asyncAuto({
      // Check arguments
      validate: cbk => {
        if (!args.chain_socket) {
          return cbk([400, 'ExpectedChainSocketToSpawnLoopServerDocker']);
        }

        if (!args.lnd_cert) {
          return cbk([400, 'ExpectedLndCertToSpawnLoopServerDocker']);
        }

        // The cert is base64, the way spawnLightningDocker returns it
        if (!isBase64(args.lnd_cert) || args.lnd_cert.length % 4) {
          return cbk([400, 'ExpectedBase64LndCertToSpawnLoopServerDocker']);
        }

        if (!args.lnd_docker_host) {
          return cbk([400, 'ExpectedLndDockerHostToSpawnLoopServerDocker']);
        }

        if (!args.lnd_macaroon) {
          return cbk([400, 'ExpectedLndMacaroonToSpawnLoopServerDocker']);
        }

        // The macaroon is hex, the way spawnLightningDocker returns it
        if (!isHex(args.lnd_macaroon)) {
          return cbk([400, 'ExpectedHexLndMacaroonToSpawnLoopServerDocker']);
        }

        return cbk();
      },

      // Decode the LND cert and macaroon to copy them into the container
      lndFiles: ['validate', ({}, cbk) => {
        return cbk(null, [
          {data: Buffer.from(args.lnd_cert, 'base64'), path: certPath},
          {data: Buffer.from(args.lnd_macaroon, 'hex'), path: macaroonPath},
        ]);
      }],

      // Make a TLS certificate for the proxy in front of the Loop server
      makeCert: ['validate', asyncify(({}) => makeSelfSignedCert({}))],

      // Spin up a Bitcoin Core for the Loop server
      spawnChain: ['lndFiles', 'makeCert', ({}, cbk) => {
        return spawnBitcoindDocker({}, cbk);
      }],

      // The Loop server chain follows the chain of the LND
      addChainPeer: ['spawnChain', ({spawnChain}, cbk) => {
        return addPeer({
          pass: spawnChain.rpc_pass,
          port: spawnChain.rpc_port,
          socket: args.chain_socket,
          user: spawnChain.rpc_user,
        },
        err => {
          // Stop the chain when it cannot follow the LND chain
          if (!!err) {
            return spawnChain.kill({}, () => cbk(err));
          }

          return cbk();
        });
      }],

      // Wait for the Loop server chain to have the blocks of the LND chain
      waitForChain: ['addChainPeer', 'spawnChain', ({spawnChain}, cbk) => {
        // The LND chain is its peer, so it has the blocks the LND chain had
        const method = cbk => checkChainSynced({
          pass: spawnChain.rpc_pass,
          port: spawnChain.rpc_port,
          socket: args.chain_socket,
          user: spawnChain.rpc_user,
        },
        cbk);

        return retryWithin({interval, method, ms: waitMs}, err => {
          // Stop the chain when it never has the LND blocks
          if (!!err) {
            return spawnChain.kill({}, () => cbk(err));
          }

          return cbk();
        });
      }],

      // Spin up the docker image with the LND cert and macaroon in it
      spawnDocker: [
        'lndFiles',
        'spawnChain',
        'waitForChain',
        ({lndFiles, spawnChain}, cbk) =>
      {
        const chain = `${spawnChain.host}:${bitcoindRpcPort}`;

        return spawnDockerImage({
          arguments: [
            'daemon',
            `--bitcoin.host=${chain}`,
            `--bitcoin.password=${spawnChain.rpc_pass}`,
            `--bitcoin.user=${spawnChain.rpc_user}`,
            // The daemon serves TLS unless told to serve plain gRPC
            '--insecure',
            `--lnd.host=${args.lnd_docker_host}:${lndRpcPort}`,
            `--lnd.macaroonpath=${macaroonPath}`,
            `--lnd.tlspath=${certPath}`,
            `--maxamt=${maxSwapTokens}`,
          ],
          files: lndFiles,
          // A Loop server version can be picked in the environment
          image: imageName(process.env.DOCKER_LOOP_SERVER_VERSION) ||
            dockerLoopServerImage,
          // Docker picks a free host port when no RPC port is given
          ports: {[rpcPort]: args.rpc_port},
        },
        (err, res) => {
          // Stop the chain when the Loop server does not start
          if (!!err) {
            return spawnChain.kill({}, () => cbk(err));
          }

          return cbk(null, res);
        });
      }],

      // Wait for the Loop server to answer requests
      waitForServer: [
        'spawnChain',
        'spawnDocker',
        ({spawnChain, spawnDocker}, cbk) =>
      {
        const dockers = [spawnDocker, spawnChain];
        const socket = loopbackSocket(spawnDocker.ports[rpcPort]);

        // Loop server images without the health service answer swap terms
        const fallback = {path: termsPath, request: termsRequest};

        const method = cbk => checkGrpcServer({fallback, socket}, cbk);

        return retryWithin({interval, method, ms: waitMs}, err => {
          // Exit early when the server answers
          if (!err) {
            return cbk();
          }

          return killDockers({dockers}, () => {
            return cbk([503, 'FailedToConnectToLoopServer', {err}]);
          });
        });
      }],

      // The Loop server takes gRPC without TLS, so TLS clients use a proxy
      startProxy: [
        'makeCert',
        'spawnChain',
        'spawnDocker',
        'waitForServer',
        ({makeCert, spawnChain, spawnDocker}, cbk) =>
      {
        return startTlsProxy({
          cert: makeCert.cert,
          key: makeCert.key,
          port: spawnDocker.ports[rpcPort],
        },
        (err, res) => {
          // Stop the Loop server and its chain when the proxy does not start
          if (!!err) {
            return killDockers({dockers: [spawnDocker, spawnChain]}, () => {
              return cbk(err);
            });
          }

          return cbk(null, res);
        });
      }],

      // Final Loop server details
      loopServer: [
        'makeCert',
        'spawnChain',
        'spawnDocker',
        'startProxy',
        ({makeCert, spawnChain, spawnDocker, startProxy}, cbk) =>
      {
        const dockers = [spawnDocker, spawnChain];

        return cbk(null, {
          cert: bufferAsBase64(makeCert.cert),
          kill: ({}, cbk) => new Promise((resolve, reject) => {
            return asyncAuto({
              // Stop passing connections on to the Loop server
              closeProxy: cbk => startProxy.close({}, cbk),

              // Stop the Loop server and its chain
              killDockers: ['closeProxy', ({}, cbk) => {
                return killDockers({dockers}, cbk);
              }],
            },
            returnResult({reject, resolve}, cbk));
          }),
          // The socket checked for readiness, as gRPC without TLS takes an IP
          socket: loopbackSocket(spawnDocker.ports[rpcPort]),
          // A TLS host name, as grpc-js warns about IP addresses as TLS names
          tls_socket: localSocket(startProxy.port),
        });
      }],
    },
    returnResult({reject, resolve, of: 'loopServer'}, cbk));
  });
};
