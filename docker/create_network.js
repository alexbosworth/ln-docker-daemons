const {randomBytes} = require('node:crypto');

const asyncAuto = require('async/auto');
const Dockerode = require('dockerode');
const {returnResult} = require('asyncjs-util');

const removeNetwork = require('./remove_network');
const runLabels = require('./run_labels');

const prefix = 'ln-docker-daemons-';

/** Create a Docker bridge network of its own

  {}

  @returns via cbk or Promise
  {
    network: <Network Name String>
    remove: ({}, [cbk]) => <Remove Network Promise>
  }
*/
module.exports = (args, cbk) => {
  return new Promise((resolve, reject) => {
    return asyncAuto({
      // Create the network
      create: cbk => {
        const docker = new Dockerode({});
        const network = `${prefix}${randomBytes(8).toString('hex')}`;

        return docker.createNetwork({
          Labels: runLabels({}).labels,
          Name: network,
        },
        (err, res) => {
          if (!!err) {
            return cbk([503, 'UnexpectedErrorCreatingDockerNetwork', {err}]);
          }

          return cbk(null, {
            network,
            remove: ({}, cbk) => removeNetwork({network: res}, cbk),
          });
        });
      },
    },
    returnResult({reject, resolve, of: 'create'}, cbk));
  });
};
