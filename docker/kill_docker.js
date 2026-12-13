const asyncAuto = require('async/auto');
const {returnResult} = require('asyncjs-util');

const removeContainer = require('./remove_container');

const errorAlreadyStopped = 'container already stopped';
const t = 1;

/** Kill a running docker container, returning once it is removed

  {
    container: <Docker Container Object>
    [is_immediate]: <Kill Without Waiting For a Clean Exit Bool>
  }

  @returns via cbk or Promise
*/
module.exports = (args, cbk) => {
  return new Promise((resolve, reject) => {
    return asyncAuto({
      // Check arguments
      validate: cbk => {
        if (!args.container) {
          return cbk([400, 'ExpectedContainerToKillContainer']);
        }

        return cbk();
      },

      // Stop the running image
      stop: ['validate', ({}, cbk) => {
        const stopped = err => {
          if (!!err && err.reason === errorAlreadyStopped) {
            return cbk();
          }

          if (!!err && err.statusCode === 404) {
            return cbk();
          }

          // Exit early when the container is not running to kill
          if (!!err && err.statusCode === 409) {
            return cbk();
          }

          if (!!err) {
            return cbk([503, 'UnexpectedErrorStoppingContainer', {err}]);
          }

          return cbk();
        };

        // Exit early when the container is thrown away without a clean exit
        if (!!args.is_immediate) {
          return args.container.kill({}, stopped);
        }

        return args.container.stop({t}, stopped);
      }],

      // Remove the container, waiting until it has left its networks
      remove: ['stop', ({}, cbk) => {
        return removeContainer({container: args.container}, cbk);
      }],
    },
    returnResult({reject, resolve}, cbk));
  });
};
