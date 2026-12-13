const {join} = require('node:path');
const {stat} = require('node:fs');

const asyncAuto = require('async/auto');
const {returnResult} = require('asyncjs-util');

const isClusterChannels = require('./is_cluster_channels');
const restoreCluster = require('./restore_cluster');
const spawnFreshCluster = require('./spawn_fresh_cluster');
const templateKey = require('./template_key');
const {templatesDirectory} = require('./constants');

const count = size => size || 1;
const {isInteger} = Number;
const isCapacity = n => n === undefined || (isInteger(n) && n > 0);
const isSize = n => n === undefined || n === null || (isInteger(n) && n > 0);
const manifestFile = 'manifest.json';

/** Spawn a cluster of nodes, where node i opens channel i to node i + 1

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
      // Check arguments
      validate: cbk => {
        if (!isCapacity(args.capacity)) {
          return cbk([400, 'ExpectedPositiveClusterChannelCapacity']);
        }

        if (!isSize(args.size)) {
          return cbk([400, 'ExpectedPositiveClusterSize']);
        }

        if (!isClusterChannels(args)) {
          return cbk([400, 'ExpectedValidClusterChannels']);
        }

        return cbk();
      },

      // Find a template of a cluster of this shape
      template: ['validate', ({}, cbk) => {
        const templates = process.env[templatesDirectory];

        // Exit early when the test runner made no templates
        if (!templates) {
          return cbk();
        }

        const directory = join(templates, templateKey(args).key);

        return stat(join(directory, manifestFile), err => {
          // Exit early when there is no template for this shape
          if (!!err) {
            return cbk();
          }

          return cbk(null, directory);
        });
      }],

      // Restore the cluster from its template, or make a new cluster
      cluster: ['template', ({template}, cbk) => {
        // Exit early when there is no template to restore
        if (!template) {
          return spawnFreshCluster({
            capacity: args.capacity,
            channels: args.channels,
            lnd_configuration: args.lnd_configuration,
            size: args.size,
          },
          cbk);
        }

        return restoreCluster({
          directory: template,
          lnd_configuration: args.lnd_configuration,
          size: count(args.size),
        },
        cbk);
      }],
    },
    returnResult({reject, resolve, of: 'cluster'}, cbk));
  });
};
