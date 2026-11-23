const {deepEqual} = require('node:assert').strict;
const test = require('node:test');

const asyncRetry = require('async/retry');
const {createInvoice} = require('lightning');
const {getChannels} = require('lightning');
const {getHeight} = require('lightning');
const {pay} = require('lightning');

const {spawnLightningCluster} = require('./../../');

// Spawning a cluster with channels should open channels in a line
test('Spawn Lightning cluster with channels', async () => {
  const {channels, kill, nodes} = await spawnLightningCluster({
    capacity: 1e6,
    size: 3,
  });

  try {
    const [alice, bob, carol] = nodes;

    deepEqual(channels.map(({from, to}) => [from, to]), [[0, 1], [1, 2]]);

    const counts = await Promise.all(nodes.map(async ({lnd}) => {
      return (await getChannels({lnd})).channels.length;
    }));

    deepEqual(counts, [1, 2, 1]);

    const [aliceChannel] = (await getChannels({lnd: alice.lnd})).channels;

    deepEqual(aliceChannel.capacity, 1e6);
    deepEqual(aliceChannel.partner_public_key, bob.id);

    const [carolChannel] = (await getChannels({lnd: carol.lnd})).channels;

    deepEqual(carolChannel.partner_public_key, bob.id);

    // A payment goes across the line of channels
    const {request} = await createInvoice({lnd: carol.lnd, tokens: 100});

    deepEqual((await pay({request, lnd: alice.lnd})).hops.length, 2);

    // The other nodes keep working after one node is stopped
    await alice.kill({});

    const height = (await getHeight({lnd: bob.lnd})).current_block_height;

    await bob.generate({count: 1});

    await asyncRetry({interval: 50, times: 200}, async () => {
      const {current_block_height} = await getHeight({lnd: carol.lnd});

      if (current_block_height !== height + 1) {
        throw new Error('ExpectedNewBlock');
      }
    });
  } finally {
    await kill({});
  }

  return;
});
