const {dockerBitcoindImage} = require('./constants');

const [repo] = dockerBitcoindImage.split(':');

/** Name of the Bitcoin Core image to run, DOCKER_BITCOIND_VERSION can override

  {}

  @returns
  {
    image: <Image Name String>
  }
*/
module.exports = args => {
  const version = process.env.DOCKER_BITCOIND_VERSION;

  return {image: !!version ? `${repo}:${version}` : dockerBitcoindImage};
};
