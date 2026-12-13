const {randomBytes} = require('node:crypto');

const asyncAuto = require('async/auto');
const asyncRetry = require('async/retry');
const {returnResult} = require('asyncjs-util');

const {addPeer} = require('./../bitcoinrpc');
const callEclairApi = require('./call_eclair_api');
const {createWallet} = require('./../bitcoinrpc');
const eclairImages = require('./eclair_images');
const {generateAddress} = require('./constants');
const {generateToAddress} = require('./../bitcoinrpc');
const {killDockers} = require('./../docker');
const {spawnBitcoindDocker} = require('./../bitcoind');
const {spawnDockerImage} = require('./../docker');

const apiPort = '8080/tcp';
const chainRpcPort = 18443;
const configPath = '/home/eclair/.eclair/eclair.conf';
const dataDirectory = '/home/eclair/.eclair';
const {from} = Buffer;
const generatePassword = () => randomBytes(32).toString('hex');
const interval = 100;
const readyCheckTimeout = 1000 * 5;
const {stringify} = JSON;
const times = 600;
const walletName = 'eclair';
const zmqHashBlockPort = 28334;

/** Spawn an Eclair Docker with its own Bitcoin Core Docker, on regtest

  The Bitcoin Core wallet funds Eclair, use the Eclair API to get an address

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
*/
module.exports = (args, cbk) => {
  return new Promise((resolve, reject) => {
    return asyncAuto({
      // Spawn Bitcoin Core with a wallet and the block hashes Eclair wants
      spawnChainDaemon: cbk => {
        return spawnBitcoindDocker({
          configuration: [`--zmqpubhashblock=tcp://*:${zmqHashBlockPort}`],
          image: eclairImages({}).chain_image,
          is_wallet_enabled: true,
        },
        cbk);
      },

      // Create the wallet that funds Eclair
      createWallet: ['spawnChainDaemon', ({spawnChainDaemon}, cbk) => {
        return createWallet({
          pass: spawnChainDaemon.rpc_pass,
          port: spawnChainDaemon.rpc_port,
          user: spawnChainDaemon.rpc_user,
          wallet: walletName,
        },
        err => {
          // Exit early when the wallet was created
          if (!err) {
            return cbk();
          }

          // Stop the chain daemon when there is no wallet for Eclair
          return spawnChainDaemon.kill({}, () => cbk(err));
        });
      }],

      // Generate a block, Eclair does not start on a chain without one
      generateBlock: [
        'createWallet',
        'spawnChainDaemon',
        ({spawnChainDaemon}, cbk) =>
      {
        return generateToAddress({
          address: generateAddress,
          pass: spawnChainDaemon.rpc_pass,
          port: spawnChainDaemon.rpc_port,
          user: spawnChainDaemon.rpc_user,
        },
        err => {
          // Exit early when the block was generated
          if (!err) {
            return cbk();
          }

          // Stop the chain daemon so it is not left running
          return spawnChainDaemon.kill({}, () => cbk(err));
        });
      }],

      // Spawn Eclair, configured to use the chain daemon
      spawnEclair: [
        'generateBlock',
        'spawnChainDaemon',
        ({spawnChainDaemon}, cbk) =>
      {
        const chain = spawnChainDaemon.host;
        const pass = generatePassword();
        const rpcPass = stringify(spawnChainDaemon.rpc_pass);
        const rpcUser = stringify(spawnChainDaemon.rpc_user);
        const zmqTxPort = spawnChainDaemon.zmq_tx_port;

        // Eclair reads its settings from the configuration in its data dir
        const settings = [
          `eclair.api.binding-ip = "0.0.0.0"`,
          `eclair.api.enabled = true`,
          `eclair.api.password = "${pass}"`,
          `eclair.api.port = 8080`,
          `eclair.bitcoind.host = "${chain}"`,
          `eclair.bitcoind.rpcpassword = ${rpcPass}`,
          `eclair.bitcoind.rpcport = ${chainRpcPort}`,
          `eclair.bitcoind.rpcuser = ${rpcUser}`,
          `eclair.bitcoind.zmqblock = "tcp://${chain}:${zmqHashBlockPort}"`,
          `eclair.bitcoind.zmqtx = "tcp://${chain}:${zmqTxPort}"`,
          `eclair.chain = "regtest"`,
          // A low balance would otherwise limit payments for a long time
          `eclair.channel.channel-update.balance-thresholds = []`,
        ];

        const config = settings.concat(args.configuration || []).join('\n');

        return spawnDockerImage({
          arguments: ['polar-eclair', `--datadir=${dataDirectory}`],
          files: [{data: from(`${config}\n`), path: configPath}],
          image: eclairImages({}).image,
          ports: {[apiPort]: undefined},
        },
        (err, res) => {
          // Stop the chain daemon when Eclair does not start
          if (!!err) {
            return spawnChainDaemon.kill({}, () => cbk(err));
          }

          return cbk(null, {pass, docker: res, port: res.ports[apiPort]});
        });
      }],

      // Wait for the Eclair API to answer
      getInfo: [
        'spawnChainDaemon',
        'spawnEclair',
        ({spawnChainDaemon, spawnEclair}, cbk) =>
      {
        return asyncRetry({interval, times}, cbk => {
          return callEclairApi({
            method: 'getinfo',
            pass: spawnEclair.pass,
            port: spawnEclair.port,
            timeout: readyCheckTimeout,
          },
          cbk);
        },
        (err, res) => {
          // Exit early when Eclair is answering
          if (!err) {
            return cbk(null, res);
          }

          const dockers = [spawnChainDaemon, spawnEclair.docker];

          // Stop both daemons when Eclair never answers
          return killDockers({dockers}, () => cbk(err));
        });
      }],

      // Return the result
      daemon: [
        'getInfo',
        'spawnChainDaemon',
        'spawnEclair',
        ({getInfo, spawnChainDaemon, spawnEclair}, cbk) =>
      {
        const chain = {
          pass: spawnChainDaemon.rpc_pass,
          port: spawnChainDaemon.rpc_port,
          user: spawnChainDaemon.rpc_user,
        };

        const dockers = [spawnChainDaemon, spawnEclair.docker];

        return cbk(null, {
          add_chain_peer: (args, cbk) => {
            return addPeer({...chain, socket: args.socket}, cbk);
          },
          chain_socket: spawnChainDaemon.host,
          generate: (args, cbk) => generateToAddress({
            ...chain,
            address: args.address,
            count: args.count,
          },
          cbk),
          kill: ({}, cbk) => killDockers({dockers}, cbk),
          ln_socket: `${spawnEclair.docker.host}:9735`,
          public_key: getInfo.nodeId,
          request: (args, cbk) => callEclairApi({
            method: args.method,
            params: args.params,
            pass: spawnEclair.pass,
            port: spawnEclair.port,
          },
          cbk),
        });
      }],
    },
    returnResult({reject, resolve, of: 'daemon'}, cbk));
  });
};
