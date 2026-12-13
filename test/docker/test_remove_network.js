const {equal} = require('node:assert').strict;
const {rejects} = require('node:assert').strict;
const test = require('node:test');

const fastForward = require('./fast_forward');
const method = require('./../../docker/remove_network');

const inUse = {statusCode: 403};

// Make a network that answers removals with the given results, then success
const makeNetwork = args => {
  const calls = {removes: 0};
  const results = [...(args.results || [])];

  const network = {
    remove: cbk => {
      calls.removes += 1;

      // A network that is always in use keeps its containers attached
      if (args.is_always_used) {
        return cbk(inUse);
      }

      return cbk(results.length ? results.shift() : null);
    },
  };

  return {calls, network};
};

const tests = [
  {
    description: 'A network is removed',
    removes: 1,
  },
  {
    description: 'A network that is already gone is not an error',
    removes: 1,
    results: [{statusCode: 404}],
  },
  {
    description: 'A network is removed once its containers have detached',
    removes: 4,
    results: [inUse, inUse, inUse],
  },
  {
    description: 'A network that stays in use is an error in the end',
    error: [503, 'ExpectedNetworkWithoutContainersToRemoveNetwork'],
    is_always_used: true,
    removes: 300,
  },
  {
    description: 'A failure to remove a network is returned right away',
    error: [503, 'UnexpectedErrorRemovingNetwork'],
    removes: 1,
    results: [{statusCode: 500}],
  },
];

tests.forEach(({description, error, removes, ...results}) => {
  return test(description, async t => {
    const {calls, network} = makeNetwork(results);

    const run = () => method({network});

    if (!!error) {
      await rejects(fastForward({run, context: t}), error);
    } else {
      await fastForward({run, context: t});
    }

    return equal(calls.removes, removes);
  });
});

test('A network is expected', async () => {
  return await rejects(method({}), [400, 'ExpectedNetworkToRemoveNetwork']);
});
