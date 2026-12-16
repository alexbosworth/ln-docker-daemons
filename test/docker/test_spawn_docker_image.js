const {deepEqual} = require('node:assert').strict;
const {rejects} = require('node:assert').strict;
const test = require('node:test');
const {gzipSync} = require('node:zlib');

const fakeDocker = require('./fake_docker');
const firstFileInTar = require('./../../docker/first_file_in_tar');
const makeTar = require('./../../docker/make_tar');
const method = require('./../../docker/spawn_docker_image');

const binding = port => [{HostIp: '127.0.0.1', HostPort: port}];
const file = Buffer.from('file contents');
const image = 'example/daemon:1.0';
const longPath = `/${'a'.repeat(101)}`;
const longUnicodePath = `/${'é'.repeat(51)}`;
const path = '/data/file';
const running = containers => containers.filter(n => !n.is_removed);
const volumed = containers => containers.filter(n => !n.is_removing_volumes);
const tar = makeTar({files: [{data: file, path: 'restored'}]}).tar;

// The create request made for a spawn with an exposed port
const created = {
  Cmd: ['--flag'],
  ExposedPorts: {'5678/tcp': {}},
  HostConfig: {
    AutoRemove: true,
    PortBindings: {
      '1234/tcp': binding('1234'),
      '5678/tcp': binding(''),
    },
  },
  Image: image,
  StopTimeout: 60,
};

// A daemon that has a file and serves a port Docker picks
const daemon = () => ({
  files: {[path]: file},
  kill: () => {},
  ports: {'5678/tcp': 45678},
});

// Spawn arguments with a second port, exposed, that Docker publishes
const exposing = {
  expose: ['5678/tcp'],
  ports: {'1234/tcp': 1234, '5678/tcp': undefined},
};

// Spawn arguments for an image with a port that is published as given
const makeArgs = overrides => ({
  arguments: ['--flag'],
  image,
  ports: {'1234/tcp': 1234},
  ...overrides,
});

// What a started image with a published and an exposed port looks like
const makeExpected = overrides => ({
  archived: file,
  copied: {},
  created,
  file,
  host: '172.17.0.2',
  images: [image],
  ports: {'1234/tcp': 1234, '5678/tcp': 45678},
  stopped: null,
  ...overrides,
});

// Spawn the image, describe what was started, then stop it
const spawn = async args => {
  const res = await method(args.args);

  const [container] = args.fake.containers;
  const {file} = await res.getFile({path});

  const archive = await res.getArchive({path});
  const stopped = await res.stop({}).then(() => null, err => err[1]);

  await res.kill({});

  return {
    file,
    stopped,
    archived: firstFileInTar({tar: archive.tar}).file,
    copied: container.files || {},
    created: {
      Cmd: container.Cmd,
      ExposedPorts: container.ExposedPorts,
      HostConfig: container.HostConfig,
      Image: container.Image,
      StopTimeout: container.StopTimeout,
    },
    host: res.host,
    images: args.fake.images,
    ports: res.ports,
  };
};

const tests = [
  {
    args: makeArgs(exposing),
    description: 'An image that is already pulled is started',
    docker: {daemons: {[image]: daemon}, images: [image]},
    expected: makeExpected({}),
  },
  {
    args: makeArgs(exposing),
    description: 'An image is pulled before it is started',
    docker: {daemons: {[image]: daemon}},
    expected: makeExpected({}),
  },
  {
    args: makeArgs(exposing),
    description: 'A container that starts on a retry is used',
    docker: {daemons: {[image]: daemon}, fail: {starts: 4}, images: [image]},
    expected: makeExpected({}),
  },
  {
    args: makeArgs(exposing),
    description: 'Ports Docker does not report as published are undefined',
    docker: {
      daemons: {[image]: daemon},
      images: [image],
      network: 'unpublished',
    },
    expected: makeExpected({
      ports: {'1234/tcp': undefined, '5678/tcp': undefined},
    }),
  },
  {
    args: makeArgs({...exposing, files: [{path, data: file}]}),
    description: 'Files are copied into the container',
    docker: {daemons: {[image]: daemon}, images: [image]},
    expected: makeExpected({copied: {[path]: file}}),
  },
  {
    args: makeArgs({...exposing, files: [{data: file, path: '/data/café'}]}),
    description: 'Files with names beyond ASCII are copied with their names',
    docker: {daemons: {[image]: daemon}, images: [image]},
    expected: makeExpected({copied: {'/data/café': file}}),
  },
  {
    args: makeArgs({
      ...exposing,
      archives: [{tar, path: '/data'}, {path: '/zip', tar: gzipSync(tar)}],
      is_kept: true,
      network: 'network',
    }),
    description: 'A kept container on a network gets archives extracted',
    docker: {daemons: {[image]: daemon}, images: [image]},
    expected: makeExpected({
      copied: {'/data/restored': file, '/zip/restored': file},
      created: {
        ...created,
        HostConfig: {
          ...created.HostConfig,
          AutoRemove: false,
          NetworkMode: 'network',
        },
      },
    }),
  },
  {
    args: makeArgs(exposing),
    description: 'A failure to stop the container is returned',
    docker: {daemons: {[image]: daemon}, fail: {stops: 1}, images: [image]},
    expected: makeExpected({stopped: 'UnexpectedErrorStoppingDocker'}),
  },
  {
    args: makeArgs({}),
    description: 'Docker that is not running is an error',
    docker: {is_offline: true},
    error: [503, 'CannotConnectToDockerDaemon'],
  },
  {
    args: makeArgs({}),
    description: 'A failure to check for the image is returned',
    docker: {fail: {image: true}},
    error: [503, 'UnexpectedErrorGettingDockerImage'],
  },
  {
    args: makeArgs({}),
    description: 'A failure to start pulling the image is returned',
    docker: {fail: {pull: 'request'}},
    error: [503, 'FailedToPullImageToSpawnDockerImage'],
  },
  {
    args: makeArgs({}),
    description: 'A pull that breaks off partway is returned as a failure',
    docker: {fail: {pull: 'stream'}},
    error: [503, 'PullFailedToCompleteSpawningDockerImage'],
  },
  {
    args: makeArgs({}),
    description: 'A failure to create the container is returned',
    docker: {fail: {creates: [image]}, images: [image]},
    error: [503, 'UnexpectedErrorCreatingDockerContainer'],
  },
  {
    args: makeArgs({}),
    description: 'A container that never starts is removed',
    docker: {fail: {starts: 5}, images: [image]},
    error: [503, 'UnexpectedErrorStartingContainer'],
  },
  {
    args: makeArgs({}),
    description: 'A container that cannot be inspected is stopped',
    docker: {fail: {inspect: true}, images: [image]},
    error: [503, 'UnexpectedErrorGettingContainerDetails'],
  },
  {
    args: makeArgs({}),
    description: 'A container without a network address is stopped',
    docker: {images: [image], network: 'none'},
    error: [503, 'ExpectedNetworkAddressForDockerContainer'],
  },
  {
    args: makeArgs({files: [{path, data: file}]}),
    description: 'A container that files cannot be copied into is removed',
    docker: {fail: {copy: true}, images: [image]},
    error: [503, 'UnexpectedErrorCopyingFilesToDockerContainer'],
  },
  {
    args: makeArgs({archives: [{tar, path: '/data'}]}),
    description: 'A container archives cannot be extracted into is removed',
    docker: {fail: {copy: true}, images: [image]},
    error: [503, 'UnexpectedErrorExtractingArchiveToDockerContainer'],
  },
  {
    args: makeArgs({archives: {tar, path: '/data'}}),
    description: 'Archives are expected to be a list',
    docker: {},
    error: [400, 'ExpectedArrayOfArchivesToSpawnDockerImage'],
  },
  {
    args: makeArgs({archives: [{path: '/data', tar: 'tar'}]}),
    description: 'Archives are expected to have a tar archive',
    docker: {},
    error: [400, 'ExpectedArchiveTarAndPathToSpawnDockerImage'],
  },
  {
    args: makeArgs({arguments: undefined}),
    description: 'Arguments are expected',
    docker: {},
    error: [400, 'ExpectedArgumentsListToSpawnDockerImage'],
  },
  {
    args: makeArgs({expose: '5678/tcp'}),
    description: 'Exposed ports are expected to be a list',
    docker: {},
    error: [400, 'ExpectedExposedPortsArrayToSpawnDockerImage'],
  },
  {
    args: makeArgs({files: {path, data: file}}),
    description: 'Files are expected to be a list',
    docker: {},
    error: [400, 'ExpectedArrayOfFilesToSpawnDockerImage'],
  },
  {
    args: makeArgs({files: [{path, data: 'file contents'}]}),
    description: 'Files are expected to have data',
    docker: {},
    error: [400, 'ExpectedFileDataAndPathToSpawnDockerImage'],
  },
  {
    args: makeArgs({files: [{data: file, path: longPath}]}),
    description: 'File paths are expected to fit in an archive',
    docker: {},
    error: {message: 'ExpectedFilePathOfAtMost100BytesForTarArchive'},
  },
  {
    args: makeArgs({files: [{data: file, path: longUnicodePath}]}),
    description: 'File paths are expected to fit in an archive in bytes',
    docker: {},
    error: {message: 'ExpectedFilePathOfAtMost100BytesForTarArchive'},
  },
  {
    args: makeArgs({image: undefined}),
    description: 'An image is expected',
    docker: {},
    error: [400, 'ExpectedImageRepoNameToSpawnDockerImage'],
  },
  {
    args: makeArgs({ports: undefined}),
    description: 'Port bindings are expected',
    docker: {},
    error: [400, 'ExpectedPortBindingsToSpawnDockerImage'],
  },
];

tests.forEach(({args, description, docker, error, expected}) => {
  return test(description, async t => {
    const fake = await fakeDocker(docker);

    t.after(fake.kill);

    const call = spawn({args, fake});

    if (!!error) {
      await rejects(call, error);
    } else {
      deepEqual(await call, expected);
    }

    // Nothing is left behind, whether the spawn worked or not
    deepEqual(running(fake.containers), []);

    // Anonymous volumes go with their containers, so none are left behind
    return deepEqual(volumed(fake.containers), []);
  });
});
