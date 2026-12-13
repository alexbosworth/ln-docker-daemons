const asyncAuto = require('async/auto');
const {returnResult} = require('asyncjs-util');

/** Stop a docker container, waiting for its daemon to exit cleanly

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
          return cbk([400, 'ExpectedContainerToStopContainer']);
        }

        return cbk();
      },

      // Stop the container, which waits up to its stop timeout for an exit
      stop: ['validate', ({}, cbk) => {
        return args.container.stop({}, err => {
          if (!!err) {
            return cbk([503, 'UnexpectedErrorStoppingDocker', {err}]);
          }

          return cbk();
        });
      }],
    },
    returnResult({reject, resolve}, cbk));
  });
};
