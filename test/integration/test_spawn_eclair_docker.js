const asyncEach = require('async/each');
const asyncMap = require('async/map');
const asyncReflect = require('async/reflect');
const asyncTimes = require('async/times');
const {deepEqual} = require('node:assert').strict;
const test = require('node:test');

const {spawnEclairDocker} = require('./../../');

const capacity = 1000000;
const confirmations = 8;
const count = 2;
const interval = 500;
const maturity = 101;
const times = 60;
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

// Wait for the channel of each node to reach a state
const waitForChannels = async ({nodes, state}) => {
  for (let i = 0; i < times; i++) {
    const channels = await asyncMap(nodes, async node => {
      return await node.request({method: 'channels'});
    });

    // Exit early when the channel of every node is in the state
    if (channels.every(([n]) => !!n && n.state === state)) {
      return;
    }

    await wait(interval);
  }
};

// Two Eclair nodes with a channel should pay each other's BOLT12 offers
test('Spawn Eclair nodes that pay offers', async t => {
  // A node that fails to start does not stop the other from starting
  const nodes = await asyncTimes(count, asyncReflect(async () => {
    return await spawnEclairDocker({});
  }));

  const spawned = nodes.filter(n => !!n.value).map(n => n.value);

  t.after(async () => await asyncEach(spawned, async node => {
    return await node.kill({});
  }));

  const [control, target] = nodes.map(n => n.value);

  // Both nodes need to start for the test to continue
  deepEqual(spawned.length, nodes.length);

  // The chain of each node is the same chain
  await target.add_chain_peer({socket: `${control.chain_socket}:18444`});

  const address = await control.request({method: 'getnewaddress'});

  await control.generate({address, count: maturity});

  await control.request({
    method: 'connect',
    params: {uri: `${target.public_key}@${target.ln_socket}`},
  });

  await control.request({
    method: 'open',
    params: {
      fundingFeerateSatByte: 1,
      fundingSatoshis: capacity,
      nodeId: target.public_key,
    },
  });

  // Wait for the funding transaction to be published, then confirm it
  await waitForChannels({
    nodes: [control, target],
    state: 'WAIT_FOR_DUAL_FUNDING_CONFIRMED',
  });

  await control.generate({address, count: confirmations});

  await waitForChannels({nodes: [control, target], state: 'NORMAL'});

  const toTarget = await target.request({
    method: 'createoffer',
    params: {description: 'target'},
  });

  const paid = await control.request({
    method: 'payoffer',
    params: {amountMsat: 100000000, blocking: true, offer: toTarget.encoded},
  });

  const toControl = await control.request({
    method: 'createoffer',
    params: {description: 'control'},
  });

  const received = await target.request({
    method: 'payoffer',
    params: {amountMsat: 5000000, blocking: true, offer: toControl.encoded},
  });

  deepEqual(paid.type, 'payment-sent');
  deepEqual(received.type, 'payment-sent');

  return;
});
