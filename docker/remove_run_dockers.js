const asyncAuto = require('async/auto');
const asyncEach = require('async/each');
const Dockerode = require('dockerode');
const {returnResult} = require('asyncjs-util');

const removeContainer = require('./remove_container');
const removeNetwork = require('./remove_network');
const {runLabel} = require('./constants');

/** Remove the containers and networks made during a test run

  {
    run: <Test Run Id String>
  }

  @returns via cbk or Promise
*/
module.exports = (args, cbk) => {
  return new Promise((resolve, reject) => {
    return asyncAuto({
      // Check arguments
      validate: cbk => {
        if (!args.run) {
          return cbk([400, 'ExpectedRunIdToRemoveRunDockers']);
        }

        return cbk();
      },

      // Docker objects of the run have the label of the run
      filters: ['validate', ({}, cbk) => {
        const docker = new Dockerode({});
        const filters = JSON.stringify({label: [`${runLabel}=${args.run}`]});

        return cbk(null, {docker, filters});
      }],

      // Remove the containers of the run, running or not
      removeContainers: ['filters', ({filters}, cbk) => {
        const {docker} = filters;

        return docker.listContainers({
          all: true,
          filters: filters.filters,
        },
        (err, containers) => {
          if (!!err) {
            return cbk([503, 'UnexpectedErrorListingRunContainers', {err}]);
          }

          return asyncEach(containers, ({Id}, cbk) => {
            const container = docker.getContainer(Id);

            // Wait for containers to be gone, which takes them off networks
            return removeContainer({container}, err => {
              if (!!err) {
                return cbk([503, 'UnexpectedErrorRemovingRunDocker', {err}]);
              }

              return cbk();
            });
          },
          cbk);
        });
      }],

      // Remove the networks of the run, once no container is attached
      removeNetworks: ['filters', 'removeContainers', ({filters}, cbk) => {
        const {docker} = filters;

        return docker.listNetworks({filters: filters.filters}, (err, res) => {
          if (!!err) {
            return cbk([503, 'UnexpectedErrorListingRunNetworks', {err}]);
          }

          return asyncEach(res, (network, cbk) => {
            const {Id} = network;

            return removeNetwork({network: docker.getNetwork(Id)}, err => {
              if (!!err) {
                return cbk([503, 'UnexpectedErrorRemovingRunNetwork', {err}]);
              }

              return cbk();
            });
          },
          cbk);
        });
      }],
    },
    returnResult({reject, resolve}, cbk));
  });
};
