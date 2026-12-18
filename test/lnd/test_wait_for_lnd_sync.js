const {deepEqual} = require('node:assert').strict;
const {rejects} = require('node:assert').strict;
const test = require('node:test');

const fakeInfoLnd = require('./fake_info_lnd');
const method = require('./../../lnd/wait_for_lnd_sync');

const behind = {height: 101, is_synced: true};
const caughtUp = {height: 102, is_synced: true};
const limits = {height: 102, interval: 1, ms: 30, timeout: 5};
const silent = {delay_ms: 100, height: 102, is_synced: true};
const syncing = {height: 102, is_synced: false};
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

const tests = [
  {
    description: 'LND that is synced at the height is not waited for',
    expected: {calls: 1},
    infos: [caughtUp],
  },
  {
    description: 'LND that is synced above the height is not waited for',
    expected: {calls: 1},
    infos: [{height: 103, is_synced: true}],
  },
  {
    description: 'A synced LND that has not seen the blocks is waited for',
    expected: {calls: 3},
    infos: [behind, behind, caughtUp],
  },
  {
    description: 'LND that has seen the blocks is waited for to be synced',
    expected: {calls: 3},
    infos: [syncing, syncing, caughtUp],
  },
  {
    description: 'A failure to get the LND info is retried',
    expected: {calls: 2},
    infos: [null, caughtUp],
  },
  {
    description: 'A check that LND never answers is retried',
    expected: {calls: 2},
    infos: [silent, caughtUp],
  },
  {
    description: 'LND that never syncs returns an error',
    error: [
      503,
      'TimedOutWaitingForLndToSyncToBlocks',
      {err: [503, 'ExpectedLndSyncedToChainTip'], height: 102},
    ],
    infos: [syncing],
  },
  {
    description: 'LND that never sees the blocks returns an error',
    error: [
      503,
      'TimedOutWaitingForLndToSyncToBlocks',
      {err: [503, 'ExpectedLndChainTipAtBlockHeight'], height: 102},
    ],
    infos: [behind],
  },
  {
    description: 'LND that never answers returns an error in time',
    error: [
      503,
      'TimedOutWaitingForLndToSyncToBlocks',
      {err: [503, 'TimedOutWaitingForLndWalletInfo'], height: 102},
    ],
    infos: [silent],
  },
  {
    args: {height: undefined},
    description: 'A height is expected',
    error: [400, 'ExpectedBlockHeightToWaitForLndSync'],
    expected: {calls: 0},
    infos: [caughtUp],
  },
  {
    args: {height: -1},
    description: 'A height is expected not to be negative',
    error: [400, 'ExpectedBlockHeightToWaitForLndSync'],
    expected: {calls: 0},
    infos: [caughtUp],
  },
  {
    args: {lnd: undefined},
    description: 'An LND object is expected',
    error: [400, 'ExpectedAuthenticatedLndToWaitForLndSync'],
    expected: {calls: 0},
    infos: [caughtUp],
  },
];

tests.forEach(({args, description, error, expected, infos}) => {
  return test(description, async () => {
    const {calls, lnd} = fakeInfoLnd({infos});
    const startedAt = performance.now();

    const call = method({...limits, lnd, ...args});

    if (!!error) {
      await rejects(call, error);
    } else {
      await call;
    }

    // Waiting ends near the time limit, even when LND never answers
    deepEqual(performance.now() - startedAt < limits.ms + 50, true);

    // Answers that come after a check timed out change nothing
    await wait(silent.delay_ms);

    // Exit early when the number of checks depends on the time limit
    if (!expected) {
      return deepEqual(calls() > 1, true);
    }

    return deepEqual({calls: calls()}, expected);
  });
});

test('The default checks wait for LND', async () => {
  const {calls, lnd} = fakeInfoLnd({infos: [syncing, caughtUp]});

  await method({lnd, height: 102});

  return deepEqual(calls(), 2);
});
