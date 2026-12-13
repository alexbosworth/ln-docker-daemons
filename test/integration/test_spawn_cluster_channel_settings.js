const {deepEqual} = require('node:assert').strict;
const {rejects} = require('node:assert').strict;
const test = require('node:test');

const asyncRetry = require('async/retry');
const {createInvoice} = require('lightning');
const {getChannel} = require('lightning');
const {getChannels} = require('lightning');
const {pay} = require('lightning');

const {spawnLightningCluster} = require('./../../');

const retry = {interval: 50, times: 200};

// Alice -> Bob is public and gives Bob tokens, Bob -> Carol is private
const channels = [
  {capacity: 1e6, give_tokens: 1e5},
  {capacity: 1e6, give_tokens: 2e5, is_private: true},
];

// Spawn the cluster and check its channels work with their settings
const check = async () => {
  const cluster = await spawnLightningCluster({channels, size: 3});

  try {
    const [alice, bob, carol] = cluster.nodes;
    const [, privateChannel] = cluster.channels;

    deepEqual(cluster.channels.map(n => ({
      capacity: n.capacity,
      from: n.from,
      give_tokens: n.give_tokens,
      is_private: n.is_private,
      to: n.to,
    })),
    [
      {capacity: 1e6, from: 0, give_tokens: 1e5, is_private: false, to: 1},
      {capacity: 1e6, from: 1, give_tokens: 2e5, is_private: true, to: 2},
    ]);

    // The partners start with the tokens that were given to them
    const [bobPublic] = (await getChannels({
      lnd: bob.lnd,
      partner_public_key: alice.id,
    })).channels;

    const [carolPrivate] = (await getChannels({lnd: carol.lnd})).channels;

    deepEqual({
      bob_public: bobPublic.local_balance,
      bob_public_is_private: bobPublic.is_private,
      carol_private: carolPrivate.local_balance,
      carol_private_is_private: carolPrivate.is_private,
    },
    {
      bob_public: 1e5,
      bob_public_is_private: false,
      carol_private: 2e5,
      carol_private_is_private: true,
    });

    // Both nodes of the private channel know it, and Alice never learns of it
    const known = await getChannel({id: privateChannel.id, lnd: carol.lnd});

    deepEqual(known.policies.every(n => !!n.cltv_delta), true);

    const unknown = getChannel({id: privateChannel.id, lnd: alice.lnd});

    await rejects(unknown, [404, 'FullChannelDetailsNotFound']);

    // A new cluster can return before Carol hears of the public channel by
    // gossip, and Carol only gives a route hint through a public node
    const paidCarol = await asyncRetry(retry, async () => {
      const {request} = await createInvoice({
        is_including_private_channels: true,
        lnd: carol.lnd,
        tokens: 100,
      });

      return await pay({request, lnd: alice.lnd});
    });

    // Alice paid Carol through the private channel, using its route hint
    deepEqual(paidCarol.hops.length, 2);

    // Carol pays Alice with the tokens that were given to her and to Bob
    const paidAlice = await asyncRetry(retry, async () => {
      const {request} = await createInvoice({lnd: alice.lnd, tokens: 100});

      return await pay({request, lnd: carol.lnd});
    });

    deepEqual(paidAlice.hops.length, 2);
  } finally {
    await cluster.kill({});
  }
};

// Restored when the test runner prepared this shape, made new when run alone
test('Spawn a cluster with channel settings', async () => await check());

test('Spawn a new cluster with channel settings', async () => {
  delete process.env.LN_DOCKER_DAEMONS_TEMPLATES;

  return await check();
});
