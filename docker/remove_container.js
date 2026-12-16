const asyncAuto = require('async/auto');
const asyncRetry = require('async/retry');
const {returnResult} = require('asyncjs-util');

const goneRetry = {interval: 50, times: 600}; // Waits up to half a minute
const notGoneError = 'ExpectedContainerToBeRemoved';
const isGone = err => !!err && err.statusCode === 404;
const isRemoving = err => !!err && err.statusCode === 409;

/** Remove a container, returning once Docker has finished removing it

  {
    container: <Docker Container Object>
  }

  @returns via cbk or Promise
*/
module.exports = (args, cbk) => {
  return new Promise((resolve, reject) => {
    return asyncAuto({
      // Check arguments
      validate: cbk => {
        if (!args.container) {
          return cbk([400, 'ExpectedContainerToRemoveContainer']);
        }

        return cbk();
      },

      // Remove the container, forcing out a container that is still running
      remove: ['validate', ({}, cbk) => {
        // v also removes anonymous volumes, which Docker otherwise leaves
        return args.container.remove({force: true, v: true}, err => {
          // Exit early when the container is already gone
          if (isGone(err)) {
            return cbk();
          }

          // Exit early when Docker is already removing the container
          if (isRemoving(err)) {
            return cbk();
          }

          if (!!err) {
            return cbk([503, 'UnexpectedErrorRemovingContainer', {err}]);
          }

          return cbk();
        });
      }],

      // Docker may still be auto removing it, and it is only out of its
      // networks once it is gone, so wait for it to be gone
      gone: ['remove', ({}, cbk) => {
        return asyncRetry({
          errorFilter: err => err[1] === notGoneError,
          interval: goneRetry.interval,
          times: goneRetry.times,
        },
        cbk => {
          return args.container.inspect({}, err => {
            // Exit early when the container is gone
            if (isGone(err)) {
              return cbk();
            }

            if (!!err) {
              return cbk([
                503,
                'UnexpectedErrorCheckingContainerRemoved',
                {err},
              ]);
            }

            return cbk([503, notGoneError]);
          });
        },
        cbk);
      }],
    },
    returnResult({reject, resolve}, cbk));
  });
};
