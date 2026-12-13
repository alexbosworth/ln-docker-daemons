const asyncAuto = require('async/auto');
const asyncEach = require('async/each');
const asyncify = require('async/asyncify');
const asyncRetry = require('async/retry');
const {authenticatedLndGrpc} = require('lightning');
const {returnResult} = require('asyncjs-util');

const clusterChannels = require('./cluster_channels');
const {generateAddress} = require('./constants');
const generateBlocks = require('./generate_blocks');
const setupChannels = require('./setup_channels');
const {spawnLightningDocker} = require('./../lnd');

const count = size => size || 1;
const interval = 10;
const pairs = n => n.map((x, i) => n.slice(i + 1).map(y => [x, y])).flat();
const started = all => all.filter(n => !!n.value).map(n => n.value);

// Stop nodes for cleanup, ignoring any failures to stop them
const stopNodes = (nodes, cbk) => {
  return asyncEach(nodes, ({kill}, cbk) => kill({}, () => cbk()), cbk);
};

/** Spawn a cluster of new nodes, where node i opens channel i to node i + 1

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
*/
module.exports = (args, cbk) => {
  return new Promise((resolve, reject) => {
    return asyncAuto({
      // Spawn nodes
      spawn: cbk => {
        return asyncRetry({interval, times: 25}, cbk => {
          const spawning = [...Array(count(args.size))].map(() => {
            return spawnLightningDocker({
              generate_address: generateAddress,
              lnd_configuration: args.lnd_configuration,
            });
          });

          // Wait for every node to finish starting, even when one fails
          return Promise.allSettled(spawning).then(spawned => {
            const failure = spawned.find(n => n.status === 'rejected');

            // Stop the nodes that started so they are not left running
            if (!!failure) {
              return stopNodes(started(spawned), () => cbk(failure.reason));
            }

            return cbk(null, started(spawned));
          });
        },
        cbk);
      },

      // Make an LND API object for each node, which throws for bad details
      lnds: ['spawn', asyncify(({spawn}) => {
        return spawn.map(lightningDocker => {
          return authenticatedLndGrpc({
            cert: lightningDocker.cert,
            macaroon: lightningDocker.macaroon,
            socket: lightningDocker.socket,
          }).lnd;
        });
      })],

      // Describe each node of the cluster
      cluster: ['lnds', 'spawn', ({lnds, spawn}, cbk) => {
        return cbk(null, spawn.map((lightningDocker, i) => {
          const id = lightningDocker.public_key;
          const lnd = lnds[i];

          return {
            id,
            lnd,
            chain: {
              addPeer: lightningDocker.add_chain_peer,
              generateToAddress: lightningDocker.generate,
              getBlockInfo: lightningDocker.get_block_info,
              socket: lightningDocker.chain_socket,
            },
            generate: (args, cbk) => {
              return generateBlocks({
                lnd,
                address: args.address,
                count: args.count,
                generate: lightningDocker.generate,
              },
              cbk);
            },
            kill: lightningDocker.kill,
            public_key: id,
            // Making the connection throws for a macaroon that is not valid
            rpc: args => {
              const {lnd} = authenticatedLndGrpc({
                cert: lightningDocker.cert,
                macaroon: args.macaroon,
                socket: lightningDocker.socket,
              });

              return {lnd};
            },
            socket: lightningDocker.ln_socket,
            tower: lightningDocker.tower_socket,
          };
        }));
      }],

      // Connect nodes in the cluster to each other
      connect: ['cluster', ({cluster}, cbk) => {
        return asyncEach(pairs(cluster), (pair, cbk) => {
          const [a, b] = pair.map(({chain}) => chain);

          return a.addPeer({socket: b.socket}).then(() => cbk(), cbk);
        },
        cbk);
      }],

      // Open channels between neighboring nodes
      channels: ['cluster', 'connect', ({cluster}, cbk) => {
        const {channels} = clusterChannels({
          capacity: args.capacity,
          channels: args.channels,
          size: cluster.length,
        });

        // Exit early when there are no channels to create
        if (!channels.length) {
          return cbk(null, []);
        }

        return setupChannels({
          channels,
          generate_address: generateAddress,
          nodes: cluster,
        },
        cbk);
      }],

      // Final set of nodes
      nodes: ['channels', 'cluster', ({channels, cluster}, cbk) => {
        return cbk(null, {
          channels,
          kill: ({}) => asyncEach(cluster, ({kill}, cbk) => kill({}, cbk)),
          nodes: cluster.map(node => ({
            generate: node.generate,
            id: node.id,
            kill: node.kill,
            lnd: node.lnd,
            rpc: node.rpc,
            socket: node.socket,
            tower: node.tower,
          })),
        });
      }],
    },
    (err, res) => {
      // Stop the spawned nodes when the cluster cannot be set up
      if (!!err && !!res && !!res.spawn) {
        return stopNodes(res.spawn, () => {
          return returnResult({reject, resolve}, cbk)(err);
        });
      }

      return returnResult({reject, resolve, of: 'nodes'}, cbk)(err, res);
    });
  });
};
