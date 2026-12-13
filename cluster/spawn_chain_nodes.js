const asyncAuto = require('async/auto');
const asyncEach = require('async/each');
const asyncMap = require('async/map');
const {returnResult} = require('asyncjs-util');

const {generateAddress} = require('./constants');
const {generateToAddress} = require('./../bitcoinrpc');
const {spawnBitcoindDocker} = require('./../bitcoind');
const {spawnLndDocker} = require('./../lnd');

const bitcoindRpcPort = 18443;
const started = all => all.filter(n => !!n.node).map(n => n.node);

/** Spawn LND nodes that all use one Bitcoin Core chain

  {
    [chain_data]: <Chain Data Directory Tar Archive Buffer Object>
    [is_kept]: <Keep Containers After They Stop Bool>
    [lnd_configuration]: [<LND Configuration Argument String>]
    [lnd_data]: [<LND Data Directory Tar Archive Buffer Object>]
    [lnd_image]: <LND Docker Image Name String>
    [network]: <Docker Network Name String>
    size: <Nodes Count Number>
  }

  @returns via cbk or Promise
  {
    chain: {
      get_data: ({}, [cbk]) => <Get Data Directory Tar Archive Promise>
      host: <Host String>
      kill: ({}, [cbk]) => <Kill Promise>
      rpc_pass: <RPC Password String>
      rpc_port: <RPC Port Number>
      rpc_user: <RPC Username String>
      stop: ({}, [cbk]) => <Stop Gracefully Promise>
    }
    nodes: [{
      cert: <LND Base64 Serialized TLS Cert Base64 String>
      get_data: ({}, [cbk]) => <Get Data Directory Tar Archive Promise>
      host: <LND Docker Network Host String>
      kill: ({}, [cbk]) => <Kill LND Dockers Promise>
      macaroon: <LND Hex Serialized Macaroon String>
      public_key: <LND Public Key Hex String>
      socket: <LND RPC Host:Port Network Address String>
      stop: ({}, [cbk]) => <Stop Gracefully Promise>
      tower_socket: <LND Tower Socket Host:Port Network Address String>
    }]
  }
*/
module.exports = (args, cbk) => {
  return new Promise((resolve, reject) => {
    return asyncAuto({
      // Spawn the chain
      chain: cbk => {
        return spawnBitcoindDocker({
          data: args.chain_data,
          is_kept: args.is_kept,
          network: args.network,
        },
        cbk);
      },

      // Mine a block so that the chain tip is recent, necessary to start LND
      generate: ['chain', ({chain}, cbk) => {
        return generateToAddress({
          address: generateAddress,
          pass: chain.rpc_pass,
          port: chain.rpc_port,
          user: chain.rpc_user,
        },
        err => cbk(err));
      }],

      // Spawn the LNDs, waiting for every one even when one fails
      nodes: ['chain', 'generate', ({chain}, cbk) => {
        return asyncMap([...Array(args.size).keys()], (i, cbk) => {
          return spawnLndDocker({
            bitcoind_rpc_host: chain.host,
            bitcoind_rpc_pass: chain.rpc_pass,
            bitcoind_rpc_port: bitcoindRpcPort,
            bitcoind_rpc_user: chain.rpc_user,
            bitcoind_zmq_block_port: chain.zmq_block_port,
            bitcoind_zmq_tx_port: chain.zmq_tx_port,
            configuration: args.lnd_configuration,
            data: (args.lnd_data || [])[i],
            image: args.lnd_image,
            is_kept: args.is_kept,
            network: args.network,
          },
          (err, node) => cbk(null, {err, node}));
        },
        (err, spawned) => {
          const [failure] = spawned.filter(n => !!n.err);
          const nodes = started(spawned);

          // Exit early when every node started
          if (!failure) {
            return cbk(null, nodes);
          }

          // Stop the nodes that started so they are not left running
          return asyncEach(nodes, (node, cbk) => {
            return node.kill({}, () => cbk());
          },
          () => cbk(failure.err));
        });
      }],

      // The chain and its nodes
      spawned: ['chain', 'nodes', ({chain, nodes}, cbk) => {
        return cbk(null, {chain, nodes});
      }],
    },
    (err, res) => {
      // Stop the chain when the nodes cannot be started
      if (!!err && !!res && !!res.chain) {
        return res.chain.kill({}, () => {
          return returnResult({reject, resolve}, cbk)(err);
        });
      }

      return returnResult({reject, resolve, of: 'spawned'}, cbk)(err, res);
    });
  });
};
