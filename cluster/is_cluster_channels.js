const count = size => size || 1;
const {isArray} = Array;
const {isInteger} = Number;
const isOptionalBool = n => n === undefined || n === true || n === false;

// A channel has a positive capacity and gives away less than all of it
const isChannel = n => {
  // Exit early when there is no channel to check
  if (!n || !isInteger(n.capacity) || n.capacity <= 0) {
    return false;
  }

  // Exit early when nothing is given to the partner
  if (n.give_tokens === undefined) {
    return isOptionalBool(n.is_private);
  }

  if (!isInteger(n.give_tokens) || n.give_tokens < 0) {
    return false;
  }

  return n.give_tokens < n.capacity && isOptionalBool(n.is_private);
};

/** Check that the channels asked of a cluster can be opened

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
  <Channels Can Be Opened Bool>
*/
module.exports = args => {
  // Exit early when channels are not asked for one by one
  if (args.channels === undefined) {
    return true;
  }

  // Channels are asked for by capacity or one by one, not both
  if (args.capacity !== undefined || !isArray(args.channels)) {
    return false;
  }

  // Node i opens channel i to node i + 1, so there are fewer than nodes
  if (args.channels.length > count(args.size) - 1) {
    return false;
  }

  return args.channels.every(isChannel);
};
