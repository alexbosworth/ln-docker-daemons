const asyncAuto = require('async/auto');
const {returnResult} = require('asyncjs-util');

const rpc = require('./rpc');

const cmd = 'getpeerinfo';
const host = '127.0.0.1'; // Published ports bind IPv4 loopback only
const params = [];

/** Get the peers of a Bitcoin Core daemon

  {
    pass: <RPC Password String>
    port: <RPC Port Number>
    [timeout]: <Request Timeout Milliseconds Number>
    user: <RPC Username String>
  }

  @returns via cbk or Promise
  {
    peers: [{
      socket: <Peer Address String>
      starting_height: <Peer Best Chain Height When It Connected Number>
    }]
  }
*/
module.exports = (args, cbk) => {
  return new Promise((resolve, reject) => {
    return asyncAuto({
      // Check arguments
      validate: cbk => {
        if (!args.pass) {
          return cbk([400, 'ExpectedRpcPasswordToGetPeerInfo']);
        }

        if (!args.port) {
          return cbk([400, 'ExpectedRpcPortNumberToGetPeerInfo']);
        }

        if (!args.user) {
          return cbk([400, 'ExpectedRpcUsernameToGetPeerInfo']);
        }

        return cbk();
      },

      // Execute request
      request: ['validate', ({}, cbk) => {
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

      // Final peers
      peers: ['request', ({request}, cbk) => {
        const peers = (request || []).map(peer => ({
          socket: peer.addr,
          starting_height: peer.startingheight,
        }));

        return cbk(null, {peers});
      }],
    },
    returnResult({reject, resolve, of: 'peers'}, cbk));
  });
};
