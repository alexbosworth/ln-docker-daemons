const asyncAuto = require('async/auto');
const {returnResult} = require('asyncjs-util');

const rpc = require('./rpc');

const cmd = 'createwallet';
const host = '127.0.0.1'; // Published ports bind IPv4 loopback only

/** Create and load a wallet

  {
    pass: <RPC Password String>
    port: <RPC Port Number>
    user: <RPC Username String>
    wallet: <Wallet Name String>
  }

  @returns via cbk or Promise
*/
module.exports = (args, cbk) => {
  return new Promise((resolve, reject) => {
    return asyncAuto({
      // Check arguments
      validate: cbk => {
        if (!args.pass) {
          return cbk([400, 'ExpectedRpcPasswordToCreateWallet']);
        }

        if (!args.port) {
          return cbk([400, 'ExpectedRpcPortNumberToCreateWallet']);
        }

        if (!args.user) {
          return cbk([400, 'ExpectedRpcUsernameToCreateWallet']);
        }

        if (!args.wallet) {
          return cbk([400, 'ExpectedWalletNameToCreateWallet']);
        }

        return cbk();
      },

      // Execute request
      request: ['validate', ({}, cbk) => {
        return rpc({
          cmd,
          host,
          params: [args.wallet],
          pass: args.pass,
          port: args.port,
          user: args.user,
        },
        err => cbk(err));
      }],
    },
    returnResult({reject, resolve}, cbk));
  });
};
