const {deepEqual} = require('node:assert').strict;
const {fail} = require('node:assert').strict;
const test = require('node:test');

const method = require('./../../cluster/retry_unless_stopped');

const failure = [503, 'Failure'];

// Retry a task that fails until it works, stopping the work when told to
const retry = args => new Promise(resolve => {
  const stop = {};
  let tries = 0;

  return method({
    stop,
    interval: 1,
    task: cbk => {
      tries += 1;

      // The work around the task stops after a number of tries
      stop.is_stopped = tries === args.stop_after;

      return cbk(tries === args.works_on ? null : failure, tries);
    },
    times: 5,
  },
  (err, res) => resolve({err, res, tries}));
});

const tests = [
  {
    args: {works_on: 3},
    description: 'A task is retried until it works',
    expected: {err: null, res: 3, tries: 3},
  },
  {
    args: {},
    description: 'A task that never works fails after its tries',
    expected: {err: failure, res: 5, tries: 5},
  },
  {
    args: {stop_after: 2},
    description: 'No try starts after the work stopped',
    expected: {err: failure, res: 2, tries: 2},
  },
];

tests.forEach(({args, description, expected}) => {
  return test(description, async () => deepEqual(await retry(args), expected));
});

test('A task is not tried when the work already stopped', async () => {
  const err = await new Promise(resolve => {
    return method({
      interval: 1,
      stop: {is_stopped: true},
      task: fail,
      times: 5,
    },
    resolve);
  });

  return deepEqual(err, [503, 'StoppedRetryingAfterFailure']);
});
