const {createGzip} = require('node:zlib');
const {createWriteStream} = require('node:fs');
const {join} = require('node:path');
const {mkdir} = require('node:fs');
const {pipeline} = require('node:stream');
const {Readable} = require('node:stream');
const {writeFile} = require('node:fs');

const asyncAuto = require('async/auto');
const asyncEach = require('async/each');
const asyncEachOf = require('async/eachOf');
const asyncify = require('async/asyncify');
const {authenticatedLndGrpc} = require('lightning');
const {getChannel} = require('lightning');
const {getNode} = require('lightning');
const {returnResult} = require('asyncjs-util');

const clusterChannels = require('./cluster_channels');
const {createNetwork} = require('./../docker');
const {killDockers} = require('./../docker');
const {generateAddress} = require('./constants');
const {generateToAddress} = require('./../bitcoinrpc');
const setupChannels = require('./setup_channels');
const retryUnlessStopped = require('./retry_unless_stopped');
const spawnChainNodes = require('./spawn_chain_nodes');
const templateKey = require('./template_key');

const chainFile = 'chain.tar.gz';
const count = size => size || 1;
const lndFile = i => `lnd-${i}.tar.gz`;
const manifestFile = 'manifest.json';
const noNetwork = ({}, cbk) => cbk();
const syncRetry = {interval: 50, times: 2000};

// Write the gzipped data directory archive of a container to a file
const writeArchive = (args, cbk) => {
  return args.get({}, (err, res) => {
    if (!!err) {
      return cbk(err);
    }

    const file = createWriteStream(args.path);

    return pipeline(Readable.from([res.tar]), createGzip(), file, err => {
      if (!!err) {
        return cbk([503, 'UnexpectedErrorWritingTemplateData', {err}]);
      }

      return cbk();
    });
  });
};

/** Build the template of a cluster into a directory

  {
    [capacity]: <Capacity of Each Node Pair Channel Tokens Number>
    [channels]: [{
      capacity: <Channel Capacity Tokens Number>
      [give_tokens]: <Tokens to Give to the Partner Number>
      [is_private]: <Channel Is Not Announced to the Network Bool>
    }]
    directory: <Templates Directory Path String>
    [lnd_configuration]: [<LND Configuration Argument String>]
    [lnd_image]: <Make Wallets With LND Docker Image Name String>
    [size]: <Total Lightning Nodes Number>
  }

  @returns via cbk or Promise
  {
    key: <Template Key Hex String>
  }
*/
module.exports = (args, cbk) => {
  return new Promise((resolve, reject) => {
    const stop = {};

    return asyncAuto({
      // Create a network so stored peer addresses point nowhere else
      network: cbk => createNetwork({}, cbk),

      // Spawn the nodes, keeping their containers to archive their data
      spawn: ['network', ({network}, cbk) => {
        return spawnChainNodes({
          is_kept: true,
          lnd_configuration: args.lnd_configuration,
          lnd_image: args.lnd_image,
          network: network.network,
          size: count(args.size),
        },
        cbk);
      }],

      // Make an LND API object for each node, which throws for bad details
      nodes: ['spawn', asyncify(({spawn}) => {
        return spawn.nodes.map(node => ({
          chain: {
            generateToAddress: (args, cbk) => generateToAddress({
              address: args.address,
              count: args.count,
              pass: spawn.chain.rpc_pass,
              port: spawn.chain.rpc_port,
              user: spawn.chain.rpc_user,
            },
            cbk),
          },
          id: node.public_key,
          lnd: authenticatedLndGrpc({
            cert: node.cert,
            macaroon: node.macaroon,
            socket: node.socket,
          }).lnd,
          socket: `${node.host}:9735`,
        }));
      })],

      // Open the channels of the cluster
      channels: ['nodes', ({nodes}, cbk) => {
        const {channels} = clusterChannels({
          capacity: args.capacity,
          channels: args.channels,
          size: nodes.length,
        });

        // Exit early when there are no channels to create
        if (!channels.length) {
          return cbk(null, []);
        }

        return setupChannels({
          channels,
          nodes,
          generate_address: generateAddress,
        },
        cbk);
      }],

      // Nodes linked by channels are peers that gossip with each other. The
      // channels are a prefix of the line of nodes, so the nodes after it
      // have no peers and learn nothing.
      linked: ['channels', 'nodes', ({channels, nodes}, cbk) => {
        return cbk(null, nodes.slice(0, channels.length + 1));
      }],

      // Wait for nodes to know the channels with both of their policies.
      // A private channel is only ever known to its two nodes.
      synced: ['channels', 'linked', 'nodes', (res, cbk) => {
        const {channels, linked, nodes} = res;

        const checks = channels.flatMap(channel => {
          const knowing = !channel.is_private ? linked : [
            nodes[channel.from],
            nodes[channel.to],
          ];

          return knowing.map(node => ({id: channel.id, lnd: node.lnd}));
        });

        return asyncEach(checks, (check, cbk) => {
          return retryUnlessStopped({
            ...syncRetry,
            stop,
            task: cbk => {
              return getChannel({id: check.id, lnd: check.lnd}, (err, res) => {
                if (!!err) {
                  return cbk(err);
                }

                if (!!res.policies.find(n => !n.cltv_delta)) {
                  return cbk([503, 'ExpectedBothPoliciesInTemplateGraph']);
                }

                return cbk();
              });
            },
          },
          cbk);
        },
        cbk);
      }],

      // Wait for linked nodes to know the features of nodes with public
      // channels. A node with only private channels is never announced.
      announced: ['channels', 'linked', 'nodes', (res, cbk) => {
        const {channels, linked, nodes} = res;

        const publics = channels.filter(n => !n.is_private);

        const announcing = publics.flatMap(n => [n.from, n.to]);

        const checks = linked.flatMap(node => {
          return announcing.map(i => ({lnd: node.lnd, id: nodes[i].id}));
        });

        return asyncEach(checks, (check, cbk) => {
          return retryUnlessStopped({
            ...syncRetry,
            stop,
            task: cbk => {
              return getNode({
                is_omitting_channels: true,
                lnd: check.lnd,
                public_key: check.id,
              },
              (err, res) => {
                if (!!err) {
                  return cbk(err);
                }

                if (!res.features.length) {
                  return cbk([503, 'ExpectedNodeAnnouncementInTemplateGraph']);
                }

                return cbk();
              });
            },
          },
          cbk);
        },
        cbk);
      }],

      // Stop the nodes so that their data is written out
      stopNodes: ['announced', 'spawn', 'synced', ({spawn}, cbk) => {
        return asyncEach(spawn.nodes, (node, cbk) => node.stop({}, cbk), cbk);
      }],

      // Stop the chain once the nodes are no longer using it
      stop: ['spawn', 'stopNodes', ({spawn}, cbk) => {
        return spawn.chain.stop({}, cbk);
      }],

      // Make the directory for the template
      directory: ['stop', ({}, cbk) => {
        const path = join(args.directory, templateKey(args).key);

        // Not made recursively, so a removed templates directory stays removed
        return mkdir(path, err => {
          // A directory that is already there is in the templates directory
          if (!!err && err.code !== 'EEXIST') {
            return cbk([503, 'UnexpectedErrorMakingTemplateDirectory', {err}]);
          }

          return cbk(null, path);
        });
      }],

      // Write the chain data
      writeChain: ['directory', 'spawn', ({directory, spawn}, cbk) => {
        return writeArchive({
          get: spawn.chain.get_data,
          path: join(directory, chainFile),
        },
        cbk);
      }],

      // Write the data of every node
      writeNodes: ['directory', 'spawn', ({directory, spawn}, cbk) => {
        return asyncEachOf(spawn.nodes, (node, i, cbk) => {
          return writeArchive({
            get: node.get_data,
            path: join(directory, lndFile(i)),
          },
          cbk);
        },
        cbk);
      }],

      // Write the manifest last, which marks the template as ready to use
      manifest: [
        'channels',
        'directory',
        'writeChain',
        'writeNodes',
        ({channels, directory}, cbk) =>
      {
        const manifest = JSON.stringify({channels});

        return writeFile(join(directory, manifestFile), manifest, err => {
          if (!!err) {
            return cbk([503, 'UnexpectedErrorWritingTemplateManifest', {err}]);
          }

          return cbk(null, {key: templateKey(args).key});
        });
      }],
    },
    (err, res) => {
      // Stop the retries of other steps so nothing keeps running
      stop.is_stopped = !!err;

      const spawned = !!res.spawn ? res.spawn : {nodes: []};
      const removeNetwork = !!res.network ? res.network.remove : noNetwork;

      // Remove the containers and the network, which are not needed anymore
      const dockers = [].concat(spawned.nodes, spawned.chain || []);

      return killDockers({dockers}, () => removeNetwork({}, () => {
        return returnResult({reject, resolve, of: 'manifest'}, cbk)(err, res);
      }));
    });
  });
};
