const {basename} = require('node:path');
const {mkdtempSync} = require('node:fs');
const {tmpdir} = require('node:os');
const {join} = require('node:path');

const asyncAuto = require('async/auto');
const asyncEachLimit = require('async/eachLimit');
const asyncify = require('async/asyncify');
const {returnResult} = require('asyncjs-util');

const buildClusterTemplate = require('./build_cluster_template');
const buildLowscryptImage = require('./../lnd/build_lowscrypt_image');
const cleanUpLightningClusters = require('./clean_up_lightning_clusters');
const {dockerVariables} = require('./../docker/constants');
const isClusterChannels = require('./is_cluster_channels');
const lndImage = require('./../lnd/lnd_image');
const preparedRun = require('./prepared_run');
const {runVariable} = require('./../docker/constants');
const {startDockerProxy} = require('./../docker');
const templateKey = require('./template_key');
const {templatesDirectory} = require('./constants');
const {templatesPrefix} = require('./constants');

const buildsAtOnce = 2;
const {isArray} = Array;
const {isInteger} = Number;
const isCapacity = n => n === undefined || (isInteger(n) && n > 0);
const isSize = n => n === undefined || n === null || (isInteger(n) && n > 0);
const isShape = n => isCapacity(n.capacity) && isSize(n.size);
const isSpec = n => !!n && isShape(n) && isClusterChannels(n);

/** Prepare templates of clusters before tests run, so tests restore them

  {
    [is_lowscrypt]: <Make Template Wallets That Unlock Quickly Bool>
    [log]: <Log Line Function> (line) => {}
    specs: [{
      [capacity]: <Capacity of Each Node Pair Channel Tokens Number>
      [channels]: [{
        capacity: <Channel Capacity Tokens Number>
        [give_tokens]: <Tokens to Give to the Partner Number>
        [is_private]: <Channel Is Not Announced to the Network Bool>
      }]
      [lnd_configuration]: [<LND Configuration Argument String>]
      [size]: <Total Lightning Nodes Number>
    }]
  }

  @returns via cbk or Promise
  {
    templates_dir: <Templates Directory Path String>
  }
*/
module.exports = (args, cbk) => {
  return new Promise((resolve, reject) => {
    const claim = {}; // Marks this call as the one preparing the run

    return asyncAuto({
      // Check arguments
      validate: cbk => {
        if (!isArray(args.specs)) {
          return cbk([400, 'ExpectedArrayOfClusterSpecsToPrepare']);
        }

        if (!args.specs.every(isSpec)) {
          return cbk([400, 'ExpectedValidClusterSpecsToPrepare']);
        }

        // A run of this process is cleaned up before preparing another one
        if (!!preparedRun.claim) {
          return cbk([400, 'ExpectedCleanUpBeforePreparingClustersAgain']);
        }

        // A run inherited from a parent process is left to that process
        if (!!process.env[runVariable]) {
          return cbk([400, 'ExpectedNoClusterRunOfParentProcessToPrepare']);
        }

        // Claim the run right away, so a call made meanwhile is refused
        preparedRun.claim = claim;

        // A clean up while the run is starting waits for it to be cancelled
        preparedRun.starting = [];

        return cbk();
      },

      // Start a proxy to Docker that the run can stop when cleaning up
      proxy: ['validate', ({}, cbk) => startDockerProxy({}, cbk)],

      // Make a directory to hold the templates, recording the run right away
      directory: ['proxy', asyncify(({proxy}) => {
        // A clean up cancelled the run before anything of it was made
        if (!!preparedRun.is_cancelled) {
          throw [503, 'PreparingClustersCancelledByCleanUp'];
        }

        // Made synchronously, so no signal handler runs before it is recorded
        try {
          preparedRun.directory = mkdtempSync(join(tmpdir(), templatesPrefix));
        } catch (err) {
          throw [503, 'UnexpectedErrorMakingTemplatesDir', {err}];
        }

        delete preparedRun.starting;

        preparedRun.docker = {};
        preparedRun.proxy = proxy;

        // This process and the processes it starts talk to Docker by proxy
        dockerVariables.forEach(variable => {
          preparedRun.docker[variable] = process.env[variable];

          return delete process.env[variable];
        });

        // Docker objects made from now on are marked as part of this run
        process.env.DOCKER_HOST = proxy.host;
        process.env[runVariable] = basename(preparedRun.directory);
        process.env[templatesDirectory] = preparedRun.directory;

        return preparedRun.directory;
      })],

      // Build an LND whose wallets unlock quickly, to make template wallets
      lowscrypt: ['directory', ({}, cbk) => {
        // Exit early when template wallets are made by the release LND
        if (!args.is_lowscrypt || !args.specs.length) {
          return cbk(null, {});
        }

        // Restores run the release LND, which unlocks these wallets quickly
        return buildLowscryptImage({
          image: lndImage({}).image,
          log: args.log,
        },
        cbk);
      }],

      // Build each template once, a few at a time
      build: ['directory', 'lowscrypt', ({directory, lowscrypt}, cbk) => {
        const keys = args.specs.map(spec => templateKey(spec).key);

        const specs = args.specs.filter((_, i) => {
          return keys.indexOf(keys[i]) === i;
        });

        const failures = [];

        // Builds that already started finish before a failure is returned
        return asyncEachLimit(specs, buildsAtOnce, (spec, cbk) => {
          // Exit early when a build failed, so no more builds start
          if (!!failures.length) {
            return cbk();
          }

          return buildClusterTemplate({
            directory,
            capacity: spec.capacity,
            channels: spec.channels,
            lnd_configuration: spec.lnd_configuration,
            lnd_image: lowscrypt.image,
            size: spec.size,
          },
          err => {
            if (!!err) {
              failures.push(err);
            }

            return cbk();
          });
        },
        () => cbk(failures[0]));
      }],

      // Spawns in this process and the processes it starts use the templates
      prepared: ['build', 'directory', ({directory}, cbk) => {
        return cbk(null, {templates_dir: directory});
      }],
    },
    (err, res) => {
      const isClaimed = preparedRun.claim === claim;

      // Exit early when the templates are prepared, or another run is active
      if (!err || !isClaimed) {
        return returnResult({reject, resolve, of: 'prepared'}, cbk)(err, res);
      }

      // Exit early when no directory was made, letting preparing be retried
      if (!preparedRun.directory) {
        const waiting = preparedRun.starting;

        delete preparedRun.claim;
        delete preparedRun.is_cancelled;
        delete preparedRun.starting;

        // Clean ups waiting for the run to stop starting go on
        const stopped = () => {
          waiting.forEach(cleanUp => cleanUp());

          return returnResult({reject, resolve}, cbk)(err);
        };

        // Exit early when the proxy was not started
        if (!res.proxy) {
          return stopped();
        }

        return res.proxy.close({}, stopped);
      }

      // Remove what was made when the templates cannot be made
      return cleanUpLightningClusters({}, () => {
        return returnResult({reject, resolve}, cbk)(err);
      });
    });
  });
};
