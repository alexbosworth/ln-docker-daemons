const fakeLndServer = require('./../lnd/fake_lnd_server');

const certPath = '/root/.lnd/tls.cert';
const dataPath = '/root/.lnd';
const macaroonPath = '/root/.lnd/data/chain/bitcoin/regtest/admin.macaroon';
const rpcPort = '10009/tcp';

/** Make a fake Docker daemon starter that runs a fake LND

  {
    [behavior]: <Fake LND Outcomes Object>
    [failures]: [<Fail Next Call to LND Method Name String>]
    [is_without_cert]: <LND Never Writes Its TLS Certificate Bool>
    started: [<Started Fake LND Object>]
  }

  @returns
  <Start Daemon Function> ({files}) => <Started Daemon Promise>
*/
module.exports = args => {
  let starts = 0;

  return async ({files}) => {
    // The data directory holds the identity and macaroon of a wallet
    const data = !files[dataPath] ? null : JSON.parse(files[dataPath]);

    // Each new LND gets the next identity
    starts += !data ? 1 : 0;

    const lnd = await fakeLndServer({
      behavior: args.behavior,
      failures: args.failures,
      index: !data ? starts : data.index,
      macaroon: !data ? undefined : Buffer.from(data.macaroon, 'hex'),
    });

    args.started.push(lnd);

    const wallet = JSON.stringify({
      index: lnd.index,
      macaroon: lnd.macaroon.toString('hex'),
    });

    return {
      files: !!args.is_without_cert ? {} : {
        [certPath]: lnd.cert,
        [dataPath]: Buffer.from(wallet),
        [macaroonPath]: lnd.macaroon,
      },
      kill: lnd.kill,
      ports: {[rpcPort]: lnd.port},
    };
  };
};
