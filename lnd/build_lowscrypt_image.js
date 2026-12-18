const {createHash} = require('node:crypto');
const {join} = require('node:path');
const {readFileSync} = require('node:fs');
const {Readable} = require('node:stream');

const asyncAuto = require('async/auto');
const asyncify = require('async/asyncify');
const Dockerode = require('dockerode');
const {returnResult} = require('asyncjs-util');

const makeTar = require('./../docker/make_tar');

const dockerfilePath = join(__dirname, 'lowscrypt.Dockerfile');
const hashLength = 8;
const imageRepo = 'ln-docker-daemons/lnd-lowscrypt';
const isFailure = event => !!event.error;

// The tag of an image name, after a colon that is not part of a registry host
const tagOf = image => {
  const colon = image.lastIndexOf(':');

  return colon > image.lastIndexOf('/') ? image.slice(colon + 1) : '';
};

/** Build an LND image whose new wallets unlock quickly, once per LND tag
  and Dockerfile

  {
    image: <Release LND Image Name String>
    [log]: <Log Line Function> (line) => {}
  }

  @returns via cbk or Promise
  {
    image: <Lowscrypt LND Image Name String>
  }
*/
module.exports = (args, cbk) => {
  return new Promise((resolve, reject) => {
    return asyncAuto({
      // Check arguments
      validate: cbk => {
        if (!args.image) {
          return cbk([400, 'ExpectedReleaseLndImageToBuildLowscryptImage']);
        }

        // The tag is the LND release that gets built
        if (!tagOf(args.image)) {
          return cbk([400, 'ExpectedTaggedLndImageToBuildLowscryptImage']);
        }

        return cbk();
      },

      // Pack the Dockerfile as the build context, which can throw
      context: ['validate', asyncify(({}) => {
        try {
          const data = readFileSync(dockerfilePath);

          const hash = createHash('sha256').update(data).digest('hex');

          return {
            hash: hash.slice(0, hashLength),
            tar: makeTar({files: [{data, path: 'Dockerfile'}]}).tar,
          };
        } catch (err) {
          throw [503, 'UnexpectedErrorPackingLowscryptDockerfile', {err}];
        }
      })],

      // Named for the release and Dockerfile, so a change to either rebuilds
      image: ['context', ({context}, cbk) => {
        return cbk(null, `${imageRepo}:${tagOf(args.image)}-${context.hash}`);
      }],

      // Instantiate a docker object against the socket
      docker: ['validate', ({}, cbk) => cbk(null, new Dockerode({}))],

      // Check if the image was already built
      existing: ['docker', 'image', ({docker, image}, cbk) => {
        return docker.getImage(image).inspect(err => {
          // Exit early when the image is not built yet
          if (!!err && err.statusCode === 404) {
            return cbk(null, false);
          }

          if (!!err && err.code === 'ECONNREFUSED') {
            return cbk([503, 'CannotConnectToDockerDaemon']);
          }

          if (!!err) {
            return cbk([503, 'UnexpectedErrorCheckingLowscryptImage', {err}]);
          }

          return cbk(null, true);
        });
      }],

      // Build the image, which compiles LND and can take a few minutes
      build: [
        'context',
        'docker',
        'existing',
        'image',
        ({context, docker, existing, image}, cbk) =>
      {
        // Exit early when the image is already built
        if (!!existing) {
          return cbk();
        }

        // A build shows no progress, so say that it can take a while
        if (!!args.log) {
          args.log(`Building ${image}, which takes a few minutes`);
        }

        return docker.buildImage(Readable.from([context.tar]), {
          buildargs: {checkout: tagOf(args.image), lnd_image: args.image},
          forcerm: true, // Remove the build containers even when it fails
          t: image,
        },
        (err, stream) => {
          if (!!err) {
            return cbk([503, 'FailedToStartBuildingLowscryptImage', {err}]);
          }

          return docker.modem.followProgress(stream, (err, events) => {
            if (!!err) {
              return cbk([503, 'LowscryptImageBuildFailedToComplete', {err}]);
            }

            // Docker reports a failed step as an event of the build
            const failure = events.find(isFailure);

            if (!!failure) {
              return cbk([503, 'FailedToBuildLowscryptImage', {
                err: failure.error,
              }]);
            }

            return cbk();
          });
        });
      }],

      // The image is ready to run
      built: ['build', 'image', ({image}, cbk) => cbk(null, {image})],
    },
    returnResult({reject, resolve, of: 'built'}, cbk));
  });
};
