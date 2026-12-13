const {basename} = require('node:path');
const {rm} = require('node:fs');

const asyncAuto = require('async/auto');
const {returnResult} = require('asyncjs-util');

const preparedRun = require('./prepared_run');
const {removeRunDockers} = require('./../docker');
const {runVariable} = require('./../docker/constants');
const {templatesDirectory} = require('./constants');

const {keys} = Object;

/** Remove the cluster templates and the Docker objects of the test run

  {}

  @returns via cbk or Promise
*/
module.exports = (args, cbk) => {
  return new Promise((resolve, reject) => {
    const done = returnResult({reject, resolve}, cbk);

    // Exit early when a clean up is going on, sharing in its result
    if (!!preparedRun.cleaning) {
      return preparedRun.cleaning.push(done);
    }

    // Calls made while cleaning up wait for this clean up to finish
    const cleaning = [];

    preparedRun.cleaning = cleaning;

    return asyncAuto({
      // Cancel a run that is starting, waiting for it to stop
      cancel: cbk => {
        // Exit early when no run is starting
        if (!preparedRun.starting) {
          return cbk();
        }

        preparedRun.is_cancelled = true;

        return preparedRun.starting.push(() => cbk());
      },

      // Find the templates directory of the run this process prepared
      directory: ['cancel', ({}, cbk) => cbk(null, preparedRun.directory)],

      // Stop making Docker objects, waiting for Docker to make ones it is
      stop: ['directory', ({directory}, cbk) => {
        // Exit early when this process has no run
        if (!directory) {
          return cbk();
        }

        return preparedRun.proxy.stop({}, cbk);
      }],

      // Remove containers and networks left over from the run
      removeDockers: ['directory', 'stop', ({directory}, cbk) => {
        // Exit early when this process has no run
        if (!directory) {
          return cbk();
        }

        return removeRunDockers({run: basename(directory)}, cbk);
      }],

      // Remove the templates directory once its Docker objects are gone
      removeDirectory: ['directory', 'removeDockers', ({directory}, cbk) => {
        // Exit early when there is no directory to remove
        if (!directory) {
          return cbk();
        }

        return rm(directory, {force: true, recursive: true}, err => {
          if (!!err) {
            return cbk([503, 'UnexpectedErrorRemovingTemplatesDir', {err}]);
          }

          return cbk();
        });
      }],

      // Stop the proxy, once Docker objects of the run are all removed
      closeProxy: ['directory', 'removeDirectory', ({directory}, cbk) => {
        // Exit early when this process has no run
        if (!directory) {
          return cbk();
        }

        return preparedRun.proxy.close({}, cbk);
      }],

      // Forget the run only once it is removed, so a failure can be retried
      forget: ['closeProxy', 'directory', ({directory}, cbk) => {
        // Exit early when there is no run to forget
        if (!directory) {
          return cbk();
        }

        // Talk to Docker directly again, as before the run
        keys(preparedRun.docker).forEach(variable => {
          const value = preparedRun.docker[variable];

          // Exit early when the variable was not set before the run
          if (value === undefined) {
            return delete process.env[variable];
          }

          return process.env[variable] = value;
        });

        delete preparedRun.claim;
        delete preparedRun.cleaning;
        delete preparedRun.directory;
        delete preparedRun.docker;
        delete preparedRun.proxy;
        delete process.env[runVariable];
        delete process.env[templatesDirectory];

        return cbk();
      }],
    },
    err => {
      // A failed clean up lets the next call try again
      if (preparedRun.cleaning === cleaning) {
        delete preparedRun.cleaning;
      }

      cleaning.forEach(waiting => waiting(err));

      return done(err);
    });
  });
};
