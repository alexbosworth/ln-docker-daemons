const {deepEqual} = require('node:assert').strict;
const {Readable} = require('node:stream');
const {rejects} = require('node:assert').strict;
const test = require('node:test');

const method = require('./../../docker/get_archive');

const path = '/root/.lnd';
const tar = Buffer.from('tar archive');

// Make a container that answers archive requests with an error or a stream
const makeContainer = args => {
  const paths = [];

  const container = {
    getArchive: (options, cbk) => {
      paths.push(options.path);

      return cbk(args.err, args.stream);
    },
  };

  return {container, paths};
};

// A stream that fails as soon as it is read
const failing = new Readable({read: () => failing.destroy(new Error('Fail'))});

const tests = [
  {
    args: {path},
    description: 'The archive is returned',
    expected: {paths: [path], tar},
    stream: Readable.from([tar.subarray(0, 3), tar.subarray(3)]),
  },
  {
    args: {path},
    description: 'A failure to get the archive is returned',
    err: {statusCode: 404},
    error: [503, 'UnexpectedErrorGettingDockerArchive'],
  },
  {
    args: {path},
    description: 'A failure to read the archive is returned',
    error: [503, 'FailedToReadArchiveFromDocker'],
    stream: failing,
  },
  {
    args: {container: undefined, path},
    description: 'A container is expected',
    error: [400, 'ExpectedContainerToGetArchiveFromContainer'],
  },
  {
    args: {},
    description: 'A path is expected',
    error: [400, 'ExpectedPathToGetArchiveFromContainer'],
  },
];

tests.forEach(({args, description, err, error, expected, stream}) => {
  return test(description, async () => {
    const {container, paths} = makeContainer({err, stream});

    const call = method({container, ...args});

    if (!!error) {
      return await rejects(call, error);
    }

    const res = await call;

    return deepEqual({paths, tar: res.tar}, expected);
  });
});
