const fakeLndServer = require('./../lnd/fake_lnd_server');

const certPath = '/root/.lnd/tls.cert';
const dataPath = '/root/.lnd';
const flag = (cmd, k) => cmd.find(n => n.startsWith(k)).slice(k.length);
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
  <Start Daemon Function> ({cmd, daemon_at, files}) => <Started Daemon>
*/
module.exports = args => {
  let starts = 0;

  return async ({cmd, daemon_at, files}) => {
    const [host] = flag(cmd, '--bitcoind.rpchost=').split(':');

    const chain = daemon_at(host);

    // The data directory holds the identity and macaroon of a wallet
    const data = !files[dataPath] ? null : JSON.parse(files[dataPath]);

    // Each new LND gets the next identity
    starts += !data ? 1 : 0;

    const lnd = await fakeLndServer({
      behavior: args.behavior,
      failures: args.failures,
      // LND follows the height of its Bitcoin Core, or is at 1 without one
      get_height: !chain ? () => 1 : chain.height,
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
