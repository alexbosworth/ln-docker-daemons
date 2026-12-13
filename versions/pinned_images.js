const {dockerBitcoindImage} = require('./../bitcoind/constants');
const {dockerEclairBitcoindImage} = require('./../eclair/constants');
const {dockerEclairImage} = require('./../eclair/constants');
const {dockerLndImage} = require('./../lnd/constants');
const {dockerLoopServerImage} = require('./../loop/constants');

/** Default images of the daemons, with the GitHub repo of their releases

  {}

  @returns
  {
    images: [{
      daemon: <Daemon Description String>
      image: <Default Image Name String>
      [upstream]: <GitHub Releases Owner and Repo String>
    }]
  }
*/
module.exports = ({}) => {
  return {
    images: [
      {
        daemon: 'LND',
        image: dockerLndImage,
        upstream: 'lightningnetwork/lnd',
      },
      {
        daemon: 'Bitcoin Core',
        image: dockerBitcoindImage,
        upstream: 'bitcoin/bitcoin',
      },
      {
        daemon: 'Eclair',
        image: dockerEclairImage,
        upstream: 'ACINQ/eclair',
      },
      {
        daemon: 'Eclair bitcoind',
        image: dockerEclairBitcoindImage,
        upstream: 'bitcoin/bitcoin',
      },
      // The Loop server source is not public, so it has no releases to check
      {
        daemon: 'Loop server',
        image: dockerLoopServerImage,
      },
    ],
  };
};
