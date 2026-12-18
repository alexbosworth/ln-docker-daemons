const {deepEqual} = require('node:assert').strict;
const fs = require('node:fs');
const {rejects} = require('node:assert').strict;
const test = require('node:test');

const {dockerLndImage} = require('./../../lnd/constants');
const fakeDocker = require('./../docker/fake_docker');
const lowscryptImage = require('./lowscrypt_image');
const method = require('./../../lnd/build_lowscrypt_image');

const modulePath = require.resolve('./../../lnd/build_lowscrypt_image');
const [, tag] = dockerLndImage.split(':');

// Build from a release image, then describe what Docker was asked to build
const build = async args => {
  const fake = await fakeDocker(args.docker || {});

  try {
    const {image} = await method({image: args.image, log: args.log});

    const builds = fake.builds.map(n => ({
      buildargs: n.buildargs,
      t: n.t,
      tags: n.files['/Dockerfile'].toString().includes(' lowscrypt"'),
    }));

    return {builds, image};
  } finally {
    await fake.kill();
  }
};

const tests = [
  {
    description: 'An LND whose wallets unlock quickly is built for a release',
    expected: {
      builds: [{
        buildargs: {checkout: tag, lnd_image: dockerLndImage},
        t: lowscryptImage({tag}),
        tags: true,
      }],
      image: lowscryptImage({tag}),
    },
    image: dockerLndImage,
  },
  {
    description: 'An LND that was already built is not built again',
    docker: {images: [lowscryptImage({tag})]},
    expected: {builds: [], image: lowscryptImage({tag})},
    image: dockerLndImage,
  },
  {
    description: 'An LND built from another Dockerfile is built again',
    docker: {images: [`ln-docker-daemons/lnd-lowscrypt:${tag}-00000000`]},
    expected: {
      builds: [{
        buildargs: {checkout: tag, lnd_image: dockerLndImage},
        t: lowscryptImage({tag}),
        tags: true,
      }],
      image: lowscryptImage({tag}),
    },
    image: dockerLndImage,
  },
  {
    description: 'The tag of an image from a registry with a port is built',
    expected: {
      builds: [{
        buildargs: {checkout: 'v1', lnd_image: 'localhost:5000/lnd:v1'},
        t: lowscryptImage({tag: 'v1'}),
        tags: true,
      }],
      image: lowscryptImage({tag: 'v1'}),
    },
    image: 'localhost:5000/lnd:v1',
  },
  {
    description: 'A release LND image is expected',
    error: [400, 'ExpectedReleaseLndImageToBuildLowscryptImage'],
  },
  {
    description: 'A release LND image with a tag is expected',
    error: [400, 'ExpectedTaggedLndImageToBuildLowscryptImage'],
    image: 'lightninglabs/lnd',
  },
  {
    description: 'A registry port is not taken as a tag',
    error: [400, 'ExpectedTaggedLndImageToBuildLowscryptImage'],
    image: 'localhost:5000/lnd',
  },
  {
    description: 'Docker that is not running is an error',
    docker: {is_offline: true},
    error: [503, 'CannotConnectToDockerDaemon'],
    image: dockerLndImage,
  },
  {
    description: 'A failure to check for a built image is returned',
    docker: {fail: {image: true}},
    error: [503, 'UnexpectedErrorCheckingLowscryptImage'],
    image: dockerLndImage,
  },
  {
    description: 'A failure to start the build is returned',
    docker: {fail: {build: 'request'}},
    error: [503, 'FailedToStartBuildingLowscryptImage'],
    image: dockerLndImage,
  },
  {
    description: 'A build cut short is returned',
    docker: {fail: {build: 'cut'}},
    error: [503, 'LowscryptImageBuildFailedToComplete'],
    image: dockerLndImage,
  },
  {
    description: 'A build step that fails is returned',
    docker: {fail: {build: 'step'}},
    error: [503, 'FailedToBuildLowscryptImage'],
    image: dockerLndImage,
  },
];

tests.forEach(({description, docker, error, expected, image}) => {
  return test(description, async () => {
    // Exit early when the build is expected to work
    if (!error) {
      return deepEqual(await build({docker, image}), expected);
    }

    const failure = await build({docker, image}).catch(err => err);

    return deepEqual(failure.slice(0, 2), error);
  });
});

test('A Dockerfile that cannot be read is an error', async t => {
  const fake = await fakeDocker({});

  t.after(async () => {
    delete require.cache[modulePath];

    return await fake.kill();
  });

  const {readFileSync} = fs;

  // Load the method again, so it reads the Dockerfile with a failing reader
  t.mock.method(fs, 'readFileSync', (path, ...args) => {
    // Exit early when Node is loading a module
    if (!String(path).endsWith('lowscrypt.Dockerfile')) {
      return readFileSync(path, ...args);
    }

    throw new Error('ENOENT');
  });

  delete require.cache[modulePath];

  const failing = require(modulePath);

  const error = [503, 'UnexpectedErrorPackingLowscryptDockerfile'];

  return await rejects(failing({image: dockerLndImage}), error);
});

test('A build that starts is logged, and a built image is not', async () => {
  const lines = [];

  const log = line => lines.push(line);

  const built = {images: [lowscryptImage({tag})]};

  await build({log, image: dockerLndImage});

  await build({log, docker: built, image: dockerLndImage});

  return deepEqual(lines, [
    `Building ${lowscryptImage({tag})}, which takes a few minutes`,
  ]);
});
