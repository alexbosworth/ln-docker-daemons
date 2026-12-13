const {dockerLndImage} = require('./constants');

/** Name of the LND image to run, which DOCKER_LND_VERSION can override

  {}

  @returns
  {
    image: <Image Name String>
  }
*/
module.exports = args => {
  const version = process.env.DOCKER_LND_VERSION;

  return {image: !!version ? `lightninglabs/lnd:${version}` : dockerLndImage};
};
