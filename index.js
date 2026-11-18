const {setupChannel} = require('./setup');
const {spawnBitcoindDocker} = require('./bitcoind');
const {spawnLightningCluster} = require('./cluster');
const {spawnLightningDocker} =  require('./lnd');
const {spawnLndDocker} =  require('./lnd');
const {spawnLoopServerDocker} = require('./loop');

module.exports = {
  setupChannel,
  spawnBitcoindDocker,
  spawnLightningCluster,
  spawnLightningDocker,
  spawnLndDocker,
  spawnLoopServerDocker,
};
