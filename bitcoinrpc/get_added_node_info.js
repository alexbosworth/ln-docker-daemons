const asyncAuto = require('async/auto');
const {returnResult} = require('asyncjs-util');

const rpc = require('./rpc');

const cmd = 'getaddednodeinfo';
const host = '127.0.0.1'; // Published ports bind IPv4 loopback only

/** Get the connected addresses of a manually added Bitcoin Core peer

  {
    pass: <RPC Password String>
    port: <RPC Port Number>
    socket: <Peer Socket Passed to Addnode String>
    [timeout]: <Request Timeout Milliseconds Number>
    user: <RPC Username String>
  }

  @returns via cbk or Promise
  {
    addresses: [<Connected Peer Address String>]
  }
*/
module.exports = (args, cbk) => {
  return new Promise((resolve, reject) => {
    return asyncAuto({
      // Check arguments
      validate: cbk => {
        if (!args.pass) {
          return cbk([400, 'ExpectedRpcPasswordToGetAddedNodeInfo']);
        }

        if (!args.port) {
          return cbk([400, 'ExpectedRpcPortToGetAddedNodeInfo']);
        }

        if (!args.socket) {
          return cbk([400, 'ExpectedSocketToGetAddedNodeInfo']);
        }

        if (!args.user) {
          return cbk([400, 'ExpectedRpcUserToGetAddedNodeInfo']);
        }

        return cbk();
      },

      // Look up the node using the same socket that was passed to addnode
      request: ['validate', ({}, cbk) => {
        const params = [args.socket];

        return rpc({
          cmd,
          host,
          params,
          pass: args.pass,
          port: args.port,
          timeout: args.timeout,
          user: args.user,
        },
        cbk);
      }],

      // Disconnected nodes have no connected addresses
      connected: ['request', ({request}, cbk) => {
        const [node] = request || [];

        if (!node || !node.connected) {
          return cbk(null, {addresses: []});
        }

        const addresses = (node.addresses || []).map(n => n.address);

        return cbk(null, {addresses: addresses.filter(n => !!n)});
      }],
    },
    returnResult({reject, resolve, of: 'connected'}, cbk));
  });
};
