const asyncAuto = require('async/auto');
const asyncEach = require('async/each');
const {returnResult} = require('asyncjs-util');

const {isArray} = Array;

/** Kill multiple spawned Docker daemons

  {
    dockers: [{
      kill: ({[is_immediate]}, cbk) => <Kill Container Promise>
    }]
    [is_immediate]: <Kill Without Waiting For Clean Exits Bool>
  }

  @returns via cbk or Promise
*/
module.exports = (args, cbk) => {
  return new Promise((resolve, reject) => {
    return asyncAuto({
      // Check arguments
      validate: cbk => {
        if (!isArray(args.dockers)) {
          return cbk([400, 'ExpectedArrayOfDockersToKill']);
        }

        return cbk();
      },

      // Kill the dockers
      kill: ['validate', ({}, cbk) => {
        return asyncEach(args.dockers, (docker, cbk) => {
          return docker.kill({is_immediate: args.is_immediate}, cbk);
        },
        cbk);
      }],
    },
    returnResult({reject, resolve}, cbk));
  });
};
