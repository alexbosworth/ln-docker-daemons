const asyncAuto = require('async/auto');
const {returnResult} = require('asyncjs-util');

const {generateToAddress} = require('./../bitcoinrpc');
const {getBlockInfo} = require('./../bitcoinrpc');
const waitForLndSync = require('./wait_for_lnd_sync');

/** Generate blocks, then wait for LND to sync to them

  {
    address: <Address to Mine Outputs Towards String>
    [count]: <Generate Count Number>
    [interval]: <Wait Between Sync Checks Milliseconds Number>
    lnd: <Authenticated LND API Object>
    [ms]: <Sync Wait Time Limit Milliseconds Number>
    pass: <RPC Password String>
    port: <RPC Port Number>
    [timeout]: <Time Limit For One Sync Check Milliseconds Number>
    user: <RPC Username String>
  }

  @returns via cbk or Promise
  [<Generated Block Hash Hex String>]
*/
module.exports = (args, cbk) => {
  return new Promise((resolve, reject) => {
    return asyncAuto({
      // Check arguments
      validate: cbk => {
        if (!args.lnd) {
          return cbk([400, 'ExpectedAuthenticatedLndToGenerateForLnd']);
        }

        return cbk();
      },

      // Generate the blocks
      generate: ['validate', ({}, cbk) => {
        return generateToAddress({
          address: args.address,
          count: args.count,
          pass: args.pass,
          port: args.port,
          user: args.user,
        },
        cbk);
      }],

      // Get the last generated block to find the height mined to
      getBlock: ['generate', ({generate}, cbk) => {
        const [id] = generate.slice(-1);

        return getBlockInfo({
          id,
          pass: args.pass,
          port: args.port,
          user: args.user,
        },
        cbk);
      }],

      // Wait for LND to be synced at that height, so it can make transactions
      waitForSync: ['getBlock', ({getBlock}, cbk) => {
        return waitForLndSync({
          height: getBlock.height,
          interval: args.interval,
          lnd: args.lnd,
          ms: args.ms,
          timeout: args.timeout,
        },
        cbk);
      }],

      // Return the generated block hashes
      hashes: ['generate', 'waitForSync', ({generate}, cbk) => {
        return cbk(null, generate);
      }],
    },
    returnResult({reject, resolve, of: 'hashes'}, cbk));
  });
};
