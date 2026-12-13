const asyncAuto = require('async/auto');
const asyncRetry = require('async/retry');
const {returnResult} = require('asyncjs-util');

const inUseError = 'ExpectedNetworkWithoutContainersToRemoveNetwork';
const inUseRetry = {interval: 100, times: 300}; // Waits up to half a minute
const isGone = err => !!err && err.statusCode === 404;
const isInUse = err => !!err && err.statusCode === 403;

/** Remove a Docker network, waiting for containers still leaving it

  {
    network: <Dockerode Network Object>
  }

  @returns via cbk or Promise
*/
module.exports = (args, cbk) => {
  return new Promise((resolve, reject) => {
    return asyncAuto({
      // Check arguments
      validate: cbk => {
        if (!args.network) {
          return cbk([400, 'ExpectedNetworkToRemoveNetwork']);
        }

        return cbk();
      },

      // Remove the network, trying again while containers are attached
      remove: ['validate', ({}, cbk) => {
        return asyncRetry({
          errorFilter: err => err[1] === inUseError,
          interval: inUseRetry.interval,
          times: inUseRetry.times,
        },
        cbk => {
          return args.network.remove(err => {
            // Exit early when the network is already gone
            if (isGone(err)) {
              return cbk();
            }

            // Docker refuses to remove a network with active endpoints
            if (isInUse(err)) {
              return cbk([503, inUseError, {err}]);
            }

            if (!!err) {
              return cbk([503, 'UnexpectedErrorRemovingNetwork', {err}]);
            }

            return cbk();
          });
        },
        cbk);
      }],
    },
    returnResult({reject, resolve}, cbk));
  });
};
