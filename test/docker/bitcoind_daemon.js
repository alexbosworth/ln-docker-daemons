const fakeBitcoind = require('./../bitcoinrpc/fake_bitcoind');

const authFlag = '--rpcauth=';
const dataPath = '/home/bitcoin/.bitcoin';
const rpcPort = '18443/tcp';

/** Make a fake Docker daemon starter that runs a fake bitcoind

  {
    [failing_count]: <Reject Requests to Mine This Many Blocks Number>
    [generate]: <Fake bitcoind First Generate Call Behavior String>
    [is_failing_info]: <Fail Chain Info Calls After the First Bool>
    [is_refusing_peers]: <Fail Requests to Add a Peer Bool>
    [is_refusing_wallets]: <Fail Requests to Create a Wallet Bool>
    [is_unsynced]: <Peers Are Ahead of the Chain Bool>
    started: [<Started Fake bitcoind Object>]
    [unadvertised_calls]: <Show Peer Heights as -1 For This Many Calls Number>
  }

  @returns
  <Start Daemon Function> ({cmd, files}) => <Started Daemon Promise>
*/
module.exports = args => async ({cmd, files}) => {
  // The data directory holds the coinbase addresses of the chain's blocks
  const data = files[dataPath];

  const bitcoind = await fakeBitcoind({
    addresses: !data ? ['genesis'] : JSON.parse(data).addresses,
    auth: cmd.find(n => n.startsWith(authFlag)).slice(authFlag.length),
    failing_count: args.failing_count,
    generate: args.generate,
    is_failing_info: args.is_failing_info,
    is_refusing_peers: args.is_refusing_peers,
    is_refusing_wallets: args.is_refusing_wallets,
    is_unsynced: args.is_unsynced,
    unadvertised_calls: args.unadvertised_calls,
  });

  args.started.push(bitcoind);

  return {
    files: {
      get [dataPath]() {
        return Buffer.from(JSON.stringify({addresses: bitcoind.addresses}));
      },
    },
    height: () => bitcoind.addresses.length, // LND follows this height
    kill: bitcoind.kill,
    ports: {[rpcPort]: bitcoind.port},
  };
};
