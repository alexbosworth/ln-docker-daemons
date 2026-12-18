const asyncAuto = require('async/auto');
const {returnResult} = require('asyncjs-util');

const rpc = require('./rpc');

const cmd = 'getblock';
const host = '127.0.0.1'; // Published ports bind IPv4 loopback only
const infoVerbosityFlag = 1;

/** Get block info from Bitcoin Core daemon

  {
    id: <Block Hash Hex String>
    pass: <RPC Password String>
    port: <RPC Port Number>
    user: <RPC Username String>
  }

  @returns via cbk or Promise
  {
    height: <Block Height Number>
    tx: [<Transaction Id Hex String>]
  }
*/
module.exports = (args, cbk) => {
  return new Promise((resolve, reject) => {
    return asyncAuto({
      // Check arguments
      validate: cbk => {
        if (!args.id) {
          return cbk([400, 'ExpectedBlockIdToGetBlockInfo']);
        }

        if (!args.pass) {
          return cbk([400, 'ExpectedRpcPasswordToGetBlockInfo']);
        }

        if (!args.port) {
          return cbk([400, 'ExpectedRpcPortNumberToGetBlockInfo']);
        }

        if (!args.user) {
          return cbk([400, 'ExpectedRpcUsernameToGetBlockInfo']);
        }

        return cbk();
      },

      // Execute request
      request: ['validate', ({}, cbk) => {
        const params = [args.id, infoVerbosityFlag];

        return rpc({
          cmd,
          host,
          params,
          pass: args.pass,
          port: args.port,
          user: args.user,
        },
        cbk);
      }],
    },
    returnResult({reject, resolve, of: 'request'}, cbk));
  });
};
