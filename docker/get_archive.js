const asyncAuto = require('async/auto');
const {returnResult} = require('asyncjs-util');

const {concat} = Buffer;

/** Get a tar archive of a path inside a docker container

  {
    container: <Docker Container Object>
    path: <Path in Container String>
  }

  @returns via cbk or Promise
  {
    tar: <Tar Archive Buffer Object>
  }
*/
module.exports = (args, cbk) => {
  return new Promise((resolve, reject) => {
    return asyncAuto({
      // Check arguments
      validate: cbk => {
        if (!args.container) {
          return cbk([400, 'ExpectedContainerToGetArchiveFromContainer']);
        }

        if (!args.path) {
          return cbk([400, 'ExpectedPathToGetArchiveFromContainer']);
        }

        return cbk();
      },

      // Read the archive
      archive: ['validate', ({}, cbk) => {
        return args.container.getArchive({path: args.path}, (err, stream) => {
          if (!!err) {
            return cbk([503, 'UnexpectedErrorGettingDockerArchive', {err}]);
          }

          const parts = [];

          stream.on('data', part => parts.push(part));

          stream.once('error', err => {
            return cbk([503, 'FailedToReadArchiveFromDocker', {err}]);
          });

          return stream.once('end', () => cbk(null, {tar: concat(parts)}));
        });
      }],
    },
    returnResult({reject, resolve, of: 'archive'}, cbk));
  });
};
