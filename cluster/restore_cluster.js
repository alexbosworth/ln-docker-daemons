const {join} = require('node:path');
const {readFile} = require('node:fs');

const {addPeer} = require('lightning');
const asyncAuto = require('async/auto');
const asyncEach = require('async/each');
const asyncify = require('async/asyncify');
const asyncMap = require('async/map');
const {authenticatedLndGrpc} = require('lightning');
const {getChannels} = require('lightning');
const {returnResult} = require('asyncjs-util');

const generateBlocks = require('./generate_blocks');
const {createNetwork} = require('./../docker');
const {killDockers} = require('./../docker');
const {generateForLnd} = require('./../lnd');
const retryUnlessStopped = require('./retry_unless_stopped');
const spawnChainNodes = require('./spawn_chain_nodes');

const activeRetry = {interval: 20, times: 10000};
const chainFile = 'chain.tar.gz';
const connectRetry = {interval: 100, times: 1500};
const lndFile = i => `lnd-${i}.tar.gz`;
const manifestFile = 'manifest.json';
const retryCount = 1;
const retryDelay = 1;

// Restored containers are thrown away, so they are killed without a clean exit
const killNow = (dockers, cbk) => {
  return killDockers({dockers, is_immediate: true}, cbk);
};

// Read a file of the template
const read = (args, cbk) => {
  return readFile(join(args.directory, args.file), (err, data) => {
    if (!!err) {
      return cbk([503, 'UnexpectedErrorReadingClusterTemplate', {err}]);
    }

    return cbk(null, data);
  });
};

/** Restore a cluster from its template

  {
    directory: <Template Directory Path String>
    [lnd_configuration]: [<LND Configuration Argument String>]
    size: <Total Lightning Nodes Number>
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
    const stop = {};

    return asyncAuto({
      // Read the manifest
      manifest: cbk => {
        return read({directory: args.directory, file: manifestFile}, cbk);
      },

      // Parse the manifest
      template: ['manifest', asyncify(({manifest}) => {
        try {
          return JSON.parse(manifest.toString());
        } catch (err) {
          throw [503, 'ExpectedValidClusterTemplateManifest', {err}];
        }
      })],

      // Read the chain data
      chainData: cbk => {
        return read({directory: args.directory, file: chainFile}, cbk);
      },

      // Read the data of every node
      lndData: cbk => {
        return asyncMap([...Array(args.size).keys()], (i, cbk) => {
          return read({directory: args.directory, file: lndFile(i)}, cbk);
        },
        cbk);
      },

      // Make a network of its own so that nodes never reach another copy
      network: ['chainData', 'lndData', 'template', ({}, cbk) => {
        return createNetwork({}, cbk);
      }],

      // Start the chain and the nodes from their data
      spawn: [
        'chainData',
        'lndData',
        'network',
        ({chainData, lndData, network}, cbk) =>
      {
        return spawnChainNodes({
          chain_data: chainData,
          lnd_configuration: args.lnd_configuration,
          lnd_data: lndData,
          network: network.network,
          size: args.size,
        },
        cbk);
      }],

      // Make an LND API object for each node, which throws for bad details
      lnds: ['spawn', asyncify(({spawn}) => {
        return spawn.nodes.map(node => {
          return authenticatedLndGrpc({
            cert: node.cert,
            macaroon: node.macaroon,
            socket: node.socket,
          }).lnd;
        });
      })],

      // Connect channel partners again, at their new addresses
      connect: [
        'lnds',
        'spawn',
        'template',
        ({lnds, spawn, template}, cbk) =>
      {
        return asyncEach(template.channels, (channel, cbk) => {
          return retryUnlessStopped({
            ...connectRetry,
            stop,
            task: cbk => {
              return addPeer({
                lnd: lnds[channel.from],
                public_key: spawn.nodes[channel.to].public_key,
                retry_count: retryCount,
                retry_delay: retryDelay,
                socket: `${spawn.nodes[channel.to].host}:9735`,
              },
              cbk);
            },
          },
          cbk);
        },
        cbk);
      }],

      // Wait for every channel to be active again
      active: ['connect', 'lnds', 'template', ({lnds, template}, cbk) => {
        return asyncEach(template.channels, (channel, cbk) => {
          return retryUnlessStopped({
            ...activeRetry,
            stop,
            task: cbk => {
              return getChannels({
                is_active: true,
                lnd: lnds[channel.from],
              },
              (err, res) => {
                if (!!err) {
                  return cbk(err);
                }

                const isActive = res.channels.find(n => {
                  const tx = n.transaction_id === channel.transaction_id;

                  return tx && n.transaction_vout === channel.transaction_vout;
                });

                if (!isActive) {
                  return cbk([503, 'ExpectedActiveChannelInRestoredCluster']);
                }

                return cbk();
              });
            },
          },
          cbk);
        },
        cbk);
      }],

      // Final set of nodes
      cluster: [
        'active',
        'lnds',
        'network',
        'spawn',
        'template',
        ({lnds, network, spawn, template}, cbk) =>
      {
        const killing = [];
        const live = new Set(spawn.nodes);

        // Mine on the one chain of the cluster, then wait for the node's LND
        // to be synced to the new blocks
        const generate = lnd => (args, cbk) => generateForLnd({
          lnd,
          address: args.address,
          count: args.count,
          pass: spawn.chain.rpc_pass,
          port: spawn.chain.rpc_port,
          user: spawn.chain.rpc_user,
        },
        cbk);

        // Stop a node, and the chain and network once every node is stopped
        const killNode = (node, cbk) => new Promise((resolve, reject) => {
          const killed = killNow([node]);

          killing.push(killed);
          live.delete(node);

          // The last node to stop removes the chain and the network
          const isLast = !live.size;

          return asyncAuto({
            // Wait for the node to stop, holding on to any failure
            kill: cbk => killed.then(() => cbk(), err => cbk(null, err)),

            // Wait for every node to stop, ignoring failures
            others: cbk => {
              // Exit early when other nodes still use the chain
              if (!isLast) {
                return cbk();
              }

              return asyncEach(killing, (killed, cbk) => {
                return killed.then(() => cbk(), () => cbk());
              },
              cbk);
            },

            // Stop the chain once no node uses it
            chain: ['others', ({}, cbk) => {
              // Exit early when other nodes still use the chain
              if (!isLast) {
                return cbk();
              }

              return killNow([spawn.chain], cbk);
            }],

            // Remove the network once nothing is attached to it
            network: ['chain', ({}, cbk) => {
              // Exit early when other nodes still use the network
              if (!isLast) {
                return cbk();
              }

              return network.remove({}, cbk);
            }],

            // Return a failure to stop the node itself
            stopped: ['kill', 'network', ({kill}, cbk) => cbk(kill)],
          },
          returnResult({reject, resolve}, cbk));
        });

        return cbk(null, {
          channels: template.channels,
          kill: ({}) => asyncEach(spawn.nodes, (node, cbk) => {
            return killNode(node, cbk);
          }),
          nodes: spawn.nodes.map((node, i) => ({
            generate: (args, cbk) => generateBlocks({
              address: args.address,
              count: args.count,
              generate: generate(lnds[i]),
              lnd: lnds[i],
            },
            cbk),
            id: node.public_key,
            kill: ({}, cbk) => killNode(node, cbk),
            lnd: lnds[i],
            // Making the connection throws for a macaroon that is not valid
            rpc: args => ({
              lnd: authenticatedLndGrpc({
                cert: node.cert,
                macaroon: args.macaroon,
                socket: node.socket,
              }).lnd,
            }),
            socket: `${node.host}:9735`,
            tower: node.tower_socket,
          })),
        });
      }],
    },
    (err, res) => {
      // Stop the retries of other steps so nothing keeps running
      stop.is_stopped = !!err;

      // Stop the restored nodes and chain when the cluster cannot be set up
      if (!!err && !!res.network) {
        const {chain, nodes} = res.spawn || {nodes: []};

        const dockers = [].concat(nodes, chain || []);

        return killNow(dockers, () => {
          return res.network.remove({}, () => {
            return returnResult({reject, resolve}, cbk)(err);
          });
        });
      }

      return returnResult({reject, resolve, of: 'cluster'}, cbk)(err, res);
    });
  });
};
