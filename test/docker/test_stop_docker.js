const {deepEqual} = require('node:assert').strict;
const {rejects} = require('node:assert').strict;
const test = require('node:test');

const method = require('./../../docker/stop_docker');

// Make a container that records stop requests and fails when it should
const makeContainer = args => {
  const stops = [];

  const container = {
    stop: (options, cbk) => {
      stops.push(options);

      return cbk(args.err);
    },
  };

  return {container, stops};
};

const tests = [
  {
    args: {},
    description: 'The container is stopped within its own stop timeout',
    expected: {stops: [{}]},
  },
  {
    args: {},
    description: 'A failure to stop the container is returned',
    err: {statusCode: 500},
    error: [503, 'UnexpectedErrorStoppingDocker'],
  },
  {
    args: {container: undefined},
    description: 'A container is expected',
    error: [400, 'ExpectedContainerToStopContainer'],
  },
];

tests.forEach(({args, description, err, error, expected}) => {
  return test(description, async () => {
    const {container, stops} = makeContainer({err});

    const call = method({container, ...args});

    if (!!error) {
      return await rejects(call, error);
    }

    await call;

    return deepEqual({stops}, expected);
  });
});
