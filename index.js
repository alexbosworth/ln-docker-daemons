const {cleanUpLightningClusters} = require('./cluster');
const {prepareLightningClusters} = require('./cluster');
const {setupChannel} = require('./setup');
const {spawnBitcoindDocker} = require('./bitcoind');
const {spawnEclairDocker} = require('./eclair');
const {spawnLightningCluster} = require('./cluster');
const {spawnLightningDocker} =  require('./lnd');
const {spawnLndDocker} =  require('./lnd');
const {spawnLoopServerDocker} = require('./loop');

module.exports = {
  cleanUpLightningClusters,
  prepareLightningClusters,
  setupChannel,
  spawnBitcoindDocker,
  spawnEclairDocker,
  spawnLightningCluster,
  spawnLightningDocker,
  spawnLndDocker,
  spawnLoopServerDocker,
};
