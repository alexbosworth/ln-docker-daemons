const bitcoindDaemon = require('./../docker/bitcoind_daemon');
const {dockerBitcoindImage} = require('./../../bitcoind/constants');
const {dockerLndImage} = require('./../../lnd/constants');
const fakeDocker = require('./../docker/fake_docker');
const lndDaemon = require('./../docker/lnd_daemon');
const lowscryptImage = require('./../lnd/lowscrypt_image');

const images = [dockerBitcoindImage, dockerLndImage];
const [, tag] = dockerLndImage.split(':');

/** Start a fake Docker whose containers run a fake bitcoind or a fake LND

  {
    [bitcoind]: <Fake bitcoind Options Object>
    [docker]: <Fake Docker Options Object>
    [lnd]: <Fake LND Options Object>
  }

  @returns via Promise
  {
    fake: <Fake Docker Object>
    lnds: [<Started Fake LND Object>]
  }
*/
module.exports = async args => {
  const lnds = [];

  // The lowscrypt LND is the same LND, so both share the next identity
  const lnd = lndDaemon({...args.lnd, started: lnds});

  const fake = await fakeDocker({
    images,
    daemons: {
      [dockerBitcoindImage]: bitcoindDaemon({...args.bitcoind, started: []}),
      [dockerLndImage]: lnd,
      [lowscryptImage({tag})]: lnd,
    },
    ...args.docker,
  });

  return {fake, lnds};
};
