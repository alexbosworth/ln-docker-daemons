const asyncAuto = require('async/auto');
const {getWalletInfo} = require('lightning');
const {returnResult} = require('asyncjs-util');

const retryWithin = require('./../loop/retry_within');

const defaultCheckTimeoutMs = 1000 * 5;
const defaultInterval = 10;
const defaultMs = 1000 * 60;
const {isSafeInteger} = Number;

/** Wait for LND to be synced to the chain at a block height or above

  {
    height: <Block Height to Sync To Number>
    [interval]: <Wait Between Checks Milliseconds Number>
    lnd: <Authenticated LND API Object>
    [ms]: <Time Limit Milliseconds Number>
    [timeout]: <Time Limit For One Check Milliseconds Number>
  }

  @returns via cbk or Promise
*/
module.exports = (args, cbk) => {
  return new Promise((resolve, reject) => {
    return asyncAuto({
      // Check arguments
      validate: cbk => {
        if (!isSafeInteger(args.height) || args.height < 0) {
          return cbk([400, 'ExpectedBlockHeightToWaitForLndSync']);
        }

        if (!args.lnd) {
          return cbk([400, 'ExpectedAuthenticatedLndToWaitForLndSync']);
        }

        return cbk();
      },

      // Check LND until it reports being synced at the height
      wait: ['validate', ({}, cbk) => {
        // Check LND once, failing the check when LND does not answer in time
        const method = cbk => {
          const state = {};

          // A check ends once, with the answer or with the timeout
          const end = err => {
            // Exit early when the check already ended
            if (!!state.is_ended) {
              return;
            }

            state.is_ended = true;

            clearTimeout(state.timer);

            return cbk(err);
          };

          // LND can take a request and never answer it
          state.timer = setTimeout(() => {
            return end([503, 'TimedOutWaitingForLndWalletInfo']);
          },
          args.timeout || defaultCheckTimeoutMs);

          return getWalletInfo({lnd: args.lnd}, (err, res) => {
            if (!!err) {
              return end(err);
            }

            // A synced report can be from before LND saw the new blocks
            if (res.current_block_height < args.height) {
              return end([503, 'ExpectedLndChainTipAtBlockHeight']);
            }

            // LND 0.22 refuses to make transactions until it is synced
            if (!res.is_synced_to_chain) {
              return end([503, 'ExpectedLndSyncedToChainTip']);
            }

            return end();
          });
        };

        return retryWithin({
          method,
          interval: args.interval || defaultInterval,
          ms: args.ms || defaultMs,
        },
        err => {
          // Exit early when LND is synced
          if (!err) {
            return cbk();
          }

          return cbk([503, 'TimedOutWaitingForLndToSyncToBlocks', {
            err,
            height: args.height,
          }]);
        });
      }],
    },
    returnResult({reject, resolve}, cbk));
  });
};
