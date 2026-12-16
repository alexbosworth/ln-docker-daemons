const {deepEqual} = require('node:assert').strict;
const {rejects} = require('node:assert').strict;
const test = require('node:test');

const method = require('./../../docker/kill_docker');

const gone = {statusCode: 404};
const inspected = ['inspect'];
const killed = ['kill', {}];
const removed = ['remove', {force: true, v: true}];
const stopped = ['stop', {t: 1}];

// Make a container that records how it gets stopped and removed
const makeContainer = args => {
  const calls = [];
  const inspects = [...(args.inspects || [])];

  const container = {
    // The container is gone once inspections run out
    inspect: (options, cbk) => {
      calls.push(['inspect']);

      return cbk(inspects.length ? inspects.shift() : gone);
    },
    kill: (options, cbk) => {
      calls.push(['kill', options]);

      return cbk(args.stop);
    },
    remove: (options, cbk) => {
      calls.push(['remove', options]);

      return cbk(args.remove);
    },
    stop: (options, cbk) => {
      calls.push(['stop', options]);

      return cbk(args.stop);
    },
  };

  return {calls, container};
};

const tests = [
  {
    description: 'A running container is stopped and removed',
    expected: [stopped, removed, inspected],
  },
  {
    description: 'A container that already stopped is removed',
    expected: [stopped, removed, inspected],
    stop: {reason: 'container already stopped'},
  },
  {
    description: 'A container that is already gone is not an error',
    expected: [stopped, removed, inspected],
    remove: {statusCode: 404},
    stop: {statusCode: 404},
  },
  {
    description: 'A container that is being removed is waited for',
    expected: [stopped, removed, inspected, inspected, inspected],
    inspects: [null, null],
    remove: {statusCode: 409},
  },
  {
    args: {is_immediate: true},
    description: 'A container is killed right away when asked',
    expected: [killed, removed, inspected],
  },
  {
    args: {is_immediate: true},
    description: 'A killed container is waited for until it is removed',
    expected: [killed, removed, inspected, inspected],
    inspects: [null],
    remove: {statusCode: 409},
  },
  {
    args: {is_immediate: true},
    description: 'A container that is not running to kill is removed',
    expected: [killed, removed, inspected],
    stop: {statusCode: 409},
  },
  {
    description: 'A failure to stop the container is returned',
    error: [503, 'UnexpectedErrorStoppingContainer'],
    expected: [stopped],
    stop: {statusCode: 500},
  },
  {
    description: 'A failure to remove the container is returned',
    error: [503, 'UnexpectedErrorRemovingContainer'],
    expected: [stopped, removed],
    remove: {statusCode: 500},
  },
  {
    args: {container: undefined},
    description: 'A container is expected',
    error: [400, 'ExpectedContainerToKillContainer'],
    expected: [],
  },
];

tests.forEach(({args, description, error, expected, ...results}) => {
  return test(description, async () => {
    const {calls, container} = makeContainer(results);

    const call = method({container, ...args});

    if (!!error) {
      await rejects(call, error);
    } else {
      await call;
    }

    return deepEqual(calls, expected);
  });
});
