const unavailable = {details: 'Unavailable'};

/** Make an LND API that reports a height and sync status for each getInfo

  {
    infos: [{
      [delay_ms]: <Answer After Milliseconds Number>
      height: <Block Height Number>
      is_synced: <Synced to Chain Bool>
    } or <Fail Request Null>]
  }

  @returns
  {
    calls: () => <Times getInfo Was Called Number>
    lnd: <Authenticated LND API Object>
  }
*/
module.exports = args => {
  let calls = 0;

  // Answer with the next info of the list, the last one repeating
  const getInfo = ({}, cbk) => {
    const info = args.infos[Math.min(calls++, args.infos.length - 1)];

    if (info === null) {
      return cbk(unavailable);
    }

    const answer = () => cbk(null, {
      alias: 'fake',
      best_header_timestamp: '1',
      block_hash: '0'.repeat(64),
      block_height: info.height,
      chains: [{chain: 'bitcoin', network: 'regtest'}],
      color: '#000000',
      features: {},
      identity_pubkey: `03${'00'.repeat(32)}`,
      num_active_channels: 0,
      num_peers: 0,
      num_pending_channels: 0,
      synced_to_chain: info.is_synced,
      uris: [],
      version: '0.22.0-beta',
    });

    // Exit early when answering right away
    if (!info.delay_ms) {
      return answer();
    }

    return setTimeout(answer, info.delay_ms);
  };

  return {calls: () => calls, lnd: {default: {getInfo}}};
};
