const asyncAuto = require('async/auto');
const {returnResult} = require('asyncjs-util');

const rpc = require('./rpc');

const cmd = 'getblockchaininfo';
const host = '127.0.0.1'; // Published ports bind IPv4 loopback only
const params = [];

/** Get blockchain info from Bitcoin Core daemon

  {
    pass: <RPC Password String>
    port: <RPC Port Number>
    [timeout]: <Request Timeout Milliseconds Number>
    user: <RPC Username String>
  }

  @returns via cbk or Promise
  {
    blocks: <Best Chain Block Height Number>
  }
*/
module.exports = (args, cbk) => {
  return new Promise((resolve, reject) => {
    return asyncAuto({
      // Check arguments
      validate: cbk => {
        if (!args.pass) {
          return cbk([400, 'ExpectedRpcPasswordToGetBlockchainInfo']);
        }

        if (!args.port) {
          return cbk([400, 'ExpectedRpcPortNumberToGetBlockchainInfo']);
        }

        if (!args.user) {
          return cbk([400, 'ExpectedRpcUsernameToGetBlockchainInfo']);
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
    },
    returnResult({reject, resolve, of: 'request'}, cbk));
  });
};
