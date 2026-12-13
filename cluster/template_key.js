const {createHash} = require('node:crypto');

const bitcoindImage = require('./../bitcoind/bitcoind_image');
const clusterChannels = require('./cluster_channels');
const lndImage = require('./../lnd/lnd_image');
const {version} = require('./../package');

const count = size => size || 1;

/** Derive the key of the template for a cluster of the given shape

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

  @returns
  {
    key: <Template Key Hex String>
  }
*/
module.exports = args => {
  const shape = JSON.stringify({
    version,
    bitcoind: bitcoindImage({}).image,
    // Shapes that make the same channels share a template
    channels: clusterChannels(args).channels,
    lnd: lndImage({}).image,
    lnd_configuration: args.lnd_configuration || [],
    size: count(args.size),
  });

  return {key: createHash('sha256').update(shape).digest('hex')};
};
