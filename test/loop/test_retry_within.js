const {deepEqual} = require('node:assert').strict;
const test = require('node:test');

const fastForward = require('./../docker/fast_forward');
const method = require('./../../loop/retry_within');

// A method that fails until a try, and that takes a while for each try
const makeMethod = args => {
  const tries = [];

  return {
    tries,
    method: cbk => {
      tries.push(tries.length + 1);

      return setTimeout(() => {
        if (tries.length !== args.worksOn) {
          return cbk([503, 'NotYet']);
        }

        return cbk(null, {tries: tries.length});
      },
      args.tryMs);
    },
  };
};

// Retry a method with a fast clock, and describe the outcome and the tries
const retried = async args => {
  const tried = makeMethod({tryMs: args.tryMs, worksOn: args.worksOn});

  const run = () => new Promise(resolve => {
    return method({
      interval: args.interval,
      method: tried.method,
      ms: args.ms,
    },
    (err, res) => resolve({err, res}));
  });

  const {err, res} = await fastForward({run, context: args.context});

  const count = tried.tries.length;

  // Tries are counted exactly when the count does not depend on clock steps
  const tries = !!args.is_counted || count < 2 ? count : 'many';

  return {err, res, tries};
};

const tests = [
  {
    args: {interval: 100, ms: 1000, tryMs: 1, worksOn: 3},
    description: 'A method that works within the time limit is retried',
    expected: {err: null, res: {tries: 3}, tries: 'many'},
  },
  {
    args: {interval: 100, ms: 1000, tryMs: 1},
    description: 'A method that keeps failing stops at the time limit',
    expected: {err: [503, 'NotYet'], res: undefined, tries: 'many'},
  },
  {
    args: {interval: 100, ms: 1000, tryMs: 5000},
    description: 'A slow method is not tried again after the time limit',
    expected: {err: [503, 'NotYet'], res: undefined, tries: 1},
  },
  {
    args: {interval: 1500, is_counted: true, ms: 1000, tryMs: 1},
    description: 'A try is not started when the time is up during a wait',
    expected: {err: [503, 'NotYet'], res: undefined, tries: 1},
  },
];

// A late wait does not start a try after the time limit
test('A try is not started when a wait runs after the time limit', t => {
  const clock = {late: 0};
  const startedAt = performance.now();
  const tries = [];

  t.mock.method(performance, 'now', () => startedAt + clock.late);

  return new Promise(resolve => {
    return method({
      interval: 10,
      method: cbk => {
        tries.push(tries.length + 1);

        cbk([503, 'NotYet']);

        // The event loop is held up past the time limit during the wait
        return setImmediate(() => clock.late = 1000 * 60);
      },
      ms: 1000 * 30,
    },
    err => {
      deepEqual({err, tries: tries.length}, {err: [503, 'NotYet'], tries: 1});

      return resolve();
    });
  });
});

// A method that calls back more than once only ends the retrying once
test('A method that calls back twice gives one result', t => {
  const results = [];

  return new Promise(resolve => {
    method({
      interval: 10,
      method: cbk => {
        cbk(null, {tries: 1});

        return cbk(null, {tries: 2});
      },
      ms: 1000,
    },
    (err, res) => results.push(res));

    // The second call back is ignored
    return setImmediate(() => {
      deepEqual(results, [{tries: 1}]);

      return resolve();
    });
  });
});

// Setting the system clock back does not give a retry more time
test('No try starts after the time limit when the clock is set back', t => {
  const clock = {late: 0};
  const startedAt = performance.now();
  const tries = [];
  const wallClock = Date.now();

  // The system clock is set back an hour while the monotonic clock goes on
  t.mock.method(Date, 'now', () => wallClock - (!clock.late ? 0 : 36e5));
  t.mock.method(performance, 'now', () => startedAt + clock.late);

  return new Promise(resolve => {
    return method({
      interval: 10,
      method: cbk => {
        tries.push(tries.length + 1);

        cbk([503, 'NotYet']);

        return setImmediate(() => clock.late = 82);
      },
      ms: 30,
    },
    err => {
      deepEqual({err, tries: tries.length}, {err: [503, 'NotYet'], tries: 1});

      return resolve();
    });
  });
});

tests.forEach(({args, description, expected}) => {
  return test(description, async t => {
    return deepEqual(await retried({...args, context: t}), expected);
  });
});
