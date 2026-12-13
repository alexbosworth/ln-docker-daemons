const {deepEqual} = require('node:assert').strict;
const test = require('node:test');

const {getChannels} = require('lightning');

const {spawnLightningCluster} = require('./../../');

// Templates prepared by the test runner are not used by this file
delete process.env.LN_DOCKER_DAEMONS_TEMPLATES;

// Spawning a new cluster with channels should open channels in a line
test('Spawn a new Lightning cluster with channels', async () => {
  const {channels, kill, nodes} = await spawnLightningCluster({
    capacity: 1e6,
    size: 3,
  });

  try {
    deepEqual(channels.map(({from, to}) => [from, to]), [[0, 1], [1, 2]]);

    const counts = await Promise.all(nodes.map(async ({lnd}) => {
      return (await getChannels({is_active: true, lnd})).channels.length;
    }));

    deepEqual(counts, [1, 2, 1]);
  } finally {
    await kill({});
  }

  return;
});
