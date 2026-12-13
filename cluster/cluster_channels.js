const count = size => size || 1;

/** Channels of a cluster, where node i opens channel i to node i + 1

  {
    [capacity]: <Capacity of Each Node Pair Channel Tokens Number>
    [channels]: [{
      capacity: <Channel Capacity Tokens Number>
      [give_tokens]: <Tokens to Give to the Partner Number>
      [is_private]: <Channel Is Not Announced to the Network Bool>
    }]
    [size]: <Total Lightning Nodes Number>
  }

  @returns
  {
    channels: [{
      capacity: <Channel Capacity Tokens Number>
      from: <Opening Node Index Number>
      give_tokens: <Tokens Given to the Partner Number>
      is_private: <Channel Is Not Announced to the Network Bool>
      to: <Partner Node Index Number>
    }]
  }
*/
module.exports = args => {
  // Exit early when no channels are wanted
  if (!args.channels && !args.capacity) {
    return {channels: []};
  }

  const pairs = [...Array(count(args.size) - 1).keys()];

  // A capacity makes a public channel between every pair of neighbors
  const channels = args.channels || pairs.map(() => ({
    capacity: args.capacity,
  }));

  return {
    channels: channels.map((channel, i) => ({
      capacity: channel.capacity,
      from: i,
      give_tokens: channel.give_tokens || 0,
      is_private: !!channel.is_private,
      to: i + 1,
    })),
  };
};
