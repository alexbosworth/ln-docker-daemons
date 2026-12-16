const asyncAuto = require('async/auto');
const asyncEachSeries = require('async/eachSeries');
const asyncify = require('async/asyncify');
const asyncRetry = require('async/retry');
const Dockerode = require('dockerode');
const {returnResult} = require('asyncjs-util');

const getArchive = require('./get_archive');
const getFile = require('./get_file');
const killDocker = require('./kill_docker');
const makeTar = require('./make_tar');
const runLabels = require('./run_labels');
const stopDocker = require('./stop_docker');

const copyPath = '/';
const {isArray} = Array;
const isArchive = n => !!n && isBuffer(n.tar) && isString(n.path);
const {isBuffer} = Buffer;
const isFile = n => !!n && isBuffer(n.data) && isString(n.path);
const isString = n => typeof n === 'string';
const {keys} =  Object;
const localhostIp = '127.0.0.1';
// v also removes anonymous volumes, which a never started container keeps
const removeOptions = {force: true, v: true};
const stopAfterRuntimeSeconds = 60;

/** Spawn a new docker image

  An undefined external port is published on a free port that Docker picks

  {
    [archives]: [{
      path: <Extract Into Directory in Container String>
      tar: <Tar Archive, Optionally Gzipped, Buffer Object>
    }]
    arguments: [<Command Arguments String>]
    [expose]: [<Expose Port String>]
    [files]: [{
      data: <File Contents Buffer Object>
      path: <Absolute Path in Container String>
    }]
    image: <Image Name String>
    [is_kept]: <Keep Container After It Stops Bool>
    [network]: <Docker Network Name String>
    ports: {
      <Internal Port String>: <External Port Number>
    }
  }

  @returns via cbk or Promise
  {
    getArchive: ({path}, [cbk]) => <Get Path Tar Archive Promise>
    getFile: <Get File Function>
    host: <Container Network Address String>
    kill: <Kill Daemon Function>
    ports: {
      <Internal Port String>: <External Port Number>
    }
    stop: ({}, [cbk]) => <Stop Container Gracefully Promise>
  }
*/
module.exports = (args, cbk) => {
  return new Promise((resolve, reject) => {
    return asyncAuto({
      // Check arguments
      validate: cbk => {
        if (!!args.archives && !isArray(args.archives)) {
          return cbk([400, 'ExpectedArrayOfArchivesToSpawnDockerImage']);
        }

        if (!!args.archives && args.archives.some(n => !isArchive(n))) {
          return cbk([400, 'ExpectedArchiveTarAndPathToSpawnDockerImage']);
        }

        if (!isArray(args.arguments)) {
          return cbk([400, 'ExpectedArgumentsListToSpawnDockerImage']);
        }

        if (!!args.expose && !isArray(args.expose)) {
          return cbk([400, 'ExpectedExposedPortsArrayToSpawnDockerImage']);
        }

        if (!!args.files && !isArray(args.files)) {
          return cbk([400, 'ExpectedArrayOfFilesToSpawnDockerImage']);
        }

        if (!!args.files && args.files.some(n => !isFile(n))) {
          return cbk([400, 'ExpectedFileDataAndPathToSpawnDockerImage']);
        }

        if (!args.image) {
          return cbk([400, 'ExpectedImageRepoNameToSpawnDockerImage']);
        }

        if (!args.ports) {
          return cbk([400, 'ExpectedPortBindingsToSpawnDockerImage']);
        }

        return cbk();
      },

      // Instantiate a docker object against the socket
      docker: ['validate', ({}, cbk) => cbk(null, new Dockerode({}))],

      // Check if the image is cached
      getImage: ['docker', ({docker}, cbk) => {
        return docker.getImage(args.image).inspect((err, res) => {
          // Exit early when the image is not cached
          if (!!err && err.statusCode === 404) {
            return cbk();
          }

          if (!!err && err.code === 'ECONNREFUSED') {
            return cbk([503, 'CannotConnectToDockerDaemon']);
          }

          if (!!err) {
            return cbk([503, 'UnexpectedErrorGettingDockerImage', {err}]);
          }

          return cbk(null, res);
        });
      }],

      // Pull the docker image
      pull: ['docker', 'getImage', ({docker, getImage}, cbk) => {
        // Exit early when the image is already pulled
        if (!!getImage) {
          return cbk();
        }

        return docker.pull(args.image, (err, stream) => {
          if (!!err) {
            return cbk([503, 'FailedToPullImageToSpawnDockerImage', {err}]);
          }

          return docker.modem.followProgress(stream, err => {
            if (!!err) {
              return cbk([503, 'PullFailedToCompleteSpawningDockerImage']);
            }

            return cbk();
          })
        });
      }],

      // Create the container after archiving, so a throw leaves no container
      container: ['archive', 'docker', 'pull', ({docker}, cbk) => {
        const options = {
          Cmd: args.arguments,
          ExposedPorts: (args.expose || []).reduce((sum, port) => {
            sum[port.toString()] = {};

            return sum;
          },
          {}),
          HostConfig: {
            AutoRemove: !args.is_kept,
            NetworkMode: args.network,
            PortBindings: keys(args.ports).reduce((sum, port) => {
              const hostPort = args.ports[port];

              // Ports are published on localhost only, not other interfaces
              sum[port] = [{
                HostIp: localhostIp,
                // Docker picks a free host port when none is specified
                HostPort: !hostPort ? '' : `${hostPort}`,
              }];

              return sum;
            },
            {}),
          },
          Image: args.image,
          Labels: runLabels({}).labels,
          StopTimeout: stopAfterRuntimeSeconds,
        };

        return docker.createContainer(options, (err, container) => {
          if (!!err) {
            return cbk([503, 'UnexpectedErrorCreatingDockerContainer', {err}]);
          }

          return cbk(null, container);
        });
      }],

      // Archive the files to copy in, which checks that their paths fit
      archive: ['validate', asyncify(({}) => {
        // Exit early when there are no files to copy
        if (!args.files || !args.files.length) {
          return;
        }

        return makeTar({files: args.files}).tar;
      })],

      // Copy files into the container before it starts
      copy: ['archive', 'container', ({archive, container}, cbk) => {
        // Exit early when there are no files to copy
        if (!archive) {
          return cbk();
        }

        return container.putArchive(archive, {path: copyPath}, err => {
          // Exit early when the files were copied
          if (!err) {
            return cbk();
          }

          // Remove the container so a failed copy does not leave it behind
          return container.remove(removeOptions, () => cbk([
            503,
            'UnexpectedErrorCopyingFilesToDockerContainer',
            {err},
          ]));
        });
      }],

      // Extract archives into the container before it starts
      extract: ['container', 'copy', ({container}, cbk) => {
        return asyncEachSeries(args.archives || [], (archive, cbk) => {
          return container.putArchive(archive.tar, {path: archive.path}, cbk);
        },
        err => {
          // Exit early when the archives were extracted
          if (!err) {
            return cbk();
          }

          // Remove the container so a failed copy does not leave it behind
          return container.remove(removeOptions, () => cbk([
            503,
            'UnexpectedErrorExtractingArchiveToDockerContainer',
            {err},
          ]));
        });
      }],

      // Start the image
      start: ['container', 'extract', ({container}, cbk) => {
        return asyncRetry({}, cbk => {
          return container.start(err => {
            if (!!err) {
              return cbk([503, 'UnexpectedErrorStartingContainer', {err}]);
            }

            return cbk();
          });
        },
        err => {
          // Exit early when the container started
          if (!err) {
            return cbk();
          }

          // Remove the container so a failed start does not leave it behind
          return container.remove(removeOptions, () => cbk(err));
        });
      }],

      // Get the details about the container
      spawned: ['container', 'start', ({container}, cbk) => {
        return container.inspect({}, (err, res) => {
          if (!!err) {
            return killDocker({container}, () => cbk([
              503,
              'UnexpectedErrorGettingContainerDetails',
              {err},
            ]));
          }

          const network = res.NetworkSettings;
          const published = network.Ports || {};
          const attached = (network.Networks || {})[args.network || 'bridge'];

          const host = network.IPAddress || (!!attached && attached.IPAddress);

          // Exit early when the container has no network address
          if (!host) {
            return killDocker({container}, () => {
              return cbk([503, 'ExpectedNetworkAddressForDockerContainer']);
            });
          }

          return cbk(null, {
            host,
            getArchive: (args, cbk) => {
              return getArchive({container, path: args.path}, cbk);
            },
            getFile: (args, cbk) => {
              return getFile({container, path: args.path}, cbk);
            },
            kill: (args, cbk) => killDocker({
              container,
              is_immediate: args.is_immediate,
            },
            cbk),
            ports: keys(args.ports).reduce((sum, port) => {
              const [binding] = published[port] || [];

              sum[port] = !binding ? undefined : Number(binding.HostPort);

              return sum;
            },
            {}),
            stop: ({}, cbk) => stopDocker({container}, cbk),
          });
        });
      }],
    },
    returnResult({reject, resolve, of: 'spawned'}, cbk));
  });
};
