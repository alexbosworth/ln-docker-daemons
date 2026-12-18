const cleanUpLightningClusters = require('./clean_up_lightning_clusters');
const {clusterSpecs} = require('./constants');
const {lowscryptVariable} = require('./constants');
const prepareLightningClusters = require('./prepare_lightning_clusters');

/** Prepare the cluster templates in LN_DOCKER_DAEMONS_CLUSTERS for node:test
*/
async function globalSetup() {
  const specs = JSON.parse(process.env[clusterSpecs] || '[]');

  return await prepareLightningClusters({
    specs,
    is_lowscrypt: process.env[lowscryptVariable] === '1',
    log: console.log, // Say when a slow image build starts
  });
}

/** Remove the cluster templates after node:test runs every test file
*/
async function globalTeardown() {
  return await cleanUpLightningClusters({});
}

module.exports = {globalSetup, globalTeardown};
