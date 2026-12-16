const {deepEqual} = require('node:assert').strict;
const {rejects} = require('node:assert').strict;
const test = require('node:test');

const fastForward = require('./fast_forward');
const method = require('./../../docker/remove_container');

const gone = {statusCode: 404};

// Make a container that is gone once its inspections run out
const makeContainer = args => {
  const calls = {inspects: 0, removes: []};
  const inspects = [...(args.inspects || [])];

  const container = {
    inspect: (options, cbk) => {
      calls.inspects += 1;

      // A container that never goes is still there however often it is seen
      if (args.is_stuck) {
        return cbk();
      }

      return cbk(inspects.length ? inspects.shift() : gone);
    },
    remove: (options, cbk) => {
      calls.removes.push(options);

      return cbk(args.remove);
    },
  };

  return {calls, container};
};

const tests = [
  {
    description: 'A container and its volumes are removed and checked gone',
    expected: {inspects: 1, removes: [{force: true, v: true}]},
  },
  {
    description: 'A container that is already gone is not an error',
    expected: {inspects: 1, removes: [{force: true, v: true}]},
    remove: {statusCode: 404},
  },
  {
    description: 'A container that Docker is removing is waited for',
    expected: {inspects: 4, removes: [{force: true, v: true}]},
    inspects: [null, null, null],
    remove: {statusCode: 409},
  },
  {
    description: 'A container that is never removed is an error in the end',
    error: [503, 'ExpectedContainerToBeRemoved'],
    expected: {inspects: 600, removes: [{force: true, v: true}]},
    is_stuck: true,
    remove: {statusCode: 409},
  },
  {
    description: 'A failure to remove the container is returned',
    error: [503, 'UnexpectedErrorRemovingContainer'],
    expected: {inspects: 0, removes: [{force: true, v: true}]},
    remove: {statusCode: 500},
  },
  {
    description: 'A failure to check the container is gone is returned',
    error: [503, 'UnexpectedErrorCheckingContainerRemoved'],
    expected: {inspects: 1, removes: [{force: true, v: true}]},
    inspects: [{statusCode: 500}],
  },
];

tests.forEach(({description, error, expected, ...results}) => {
  return test(description, async t => {
    const {calls, container} = makeContainer(results);

    const run = () => method({container});

    if (!!error) {
      await rejects(fastForward({run, context: t}), error);
    } else {
      await fastForward({run, context: t});
    }

    return deepEqual(calls, expected);
  });
});

test('A container is expected', async () => {
  const error = [400, 'ExpectedContainerToRemoveContainer'];

  return await rejects(method({}), error);
});
