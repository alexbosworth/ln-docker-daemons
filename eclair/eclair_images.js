const {dockerEclairBitcoindImage} = require('./constants');
const {dockerEclairImage} = require('./constants');

const [chainRepo] = dockerEclairBitcoindImage.split(':');

/** Names of the Eclair and Bitcoin Core images to run

  DOCKER_ECLAIR_VERSION and DOCKER_ECLAIR_BITCOIND_VERSION override the tags

  {}

  @returns
  {
    chain_image: <Bitcoin Core Image Name String>
    image: <Eclair Image Name String>
  }
*/
module.exports = ({}) => {
  const chainVersion = process.env.DOCKER_ECLAIR_BITCOIND_VERSION;
  const version = process.env.DOCKER_ECLAIR_VERSION;

  return {
    chain_image: !!chainVersion ?
      `${chainRepo}:${chainVersion}` : dockerEclairBitcoindImage,
    image: !!version ? `polarlightning/eclair:${version}` : dockerEclairImage,
  };
};
