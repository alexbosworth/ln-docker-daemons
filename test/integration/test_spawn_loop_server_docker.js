const {connect} = require('node:http2');
const {deepEqual} = require('node:assert').strict;
const {equal} = require('node:assert').strict;
const test = require('node:test');

const {spawnLightningDocker} = require('./../../');
const {spawnLoopServerDocker} = require('./../../');

const frameHeaderBytes = 5;
const generateAddress = '2N8hwP1WmJrFF5QWABn38y63uYLhnJYJYTF';
const grpcOk = '0';
const maxSwapTokens = 5e6;
const requestDeadlineMs = 1000 * 30;
const termsPath = '/looprpc.SwapServer/LoopOutTerms';
const termsRequest = Buffer.from('0000000002080b', 'hex');
const varintWireType = 0;

// Read the varint at an offset of a message, and the offset after it
const readVarint = (message, offset) => {
  let at = offset;
  let scale = 1;
  let value = 0;

  while (message[at] >= 0x80) {
    value += (message[at] & 0x7f) * scale;
    scale *= 0x80;
    at += 1;
  }

  return {next: at + 1, value: value + message[at] * scale};
};

// Decode a protobuf message made only of varint fields, by field number
const varintFields = (message, offset = 0, fields = {}) => {
  // Exit early when the whole message is read
  if (offset >= message.length) {
    return fields;
  }

  const key = readVarint(message, offset);

  if ((key.value & 0x07) !== varintWireType) {
    throw new Error('ExpectedOnlyVarintFieldsInSwapTerms');
  }

  const field = readVarint(message, key.next);

  const decoded = {...fields, [key.value >> 3]: field.value};

  return varintFields(message, field.next, decoded);
};

// Ask a Loop server for swap out terms, and get the status and the terms
const getTerms = args => new Promise((resolve, reject) => {
  const chunks = [];
  const scheme = !args.ca ? 'http' : 'https';
  const session = connect(`${scheme}://${args.socket}`, {ca: args.ca});
  const state = {};

  // Settle once, and close the session whether the request worked or not
  const settle = (err, res) => {
    // Exit early when the request already settled
    if (!!state.is_settled) {
      return;
    }

    state.is_settled = true;

    clearTimeout(timer);

    // Destroy rather than close, so a stream that hangs cannot keep it open
    session.destroy();

    return !!err ? reject(err) : resolve(res);
  };

  // A request that gets no status in time is a failure
  const timer = setTimeout(() => {
    return settle(new Error('ExpectedGrpcStatusBeforeRequestDeadline'));
  },
  requestDeadlineMs);

  session.once('error', err => settle(err));

  const req = session.request({
    ':method': 'POST',
    ':path': termsPath,
    'content-type': 'application/grpc',
    te: 'trailers',
  });

  req.on('data', chunk => chunks.push(chunk));
  req.on('error', err => settle(err));

  // A failure has its status in the headers, a success in the trailers
  const finished = status => {
    const frame = Buffer.concat(chunks);

    const size = frame.length < frameHeaderBytes ? 0 : frame.readUInt32BE(1);

    const message = frame.subarray(frameHeaderBytes, frameHeaderBytes + size);

    // Decoding throws for terms that are not only varint fields
    try {
      return settle(null, {status, terms: varintFields(message)});
    } catch (err) {
      return settle(err);
    }
  };

  req.once('response', headers => {
    return !!headers['grpc-status'] && finished(headers['grpc-status']);
  });

  req.once('trailers', trailers => finished(trailers['grpc-status']));

  // A stream that closes before a status arrives is a failure
  req.once('close', () => {
    return settle(new Error('ExpectedGrpcStatusBeforeStreamClosed'));
  });

  // The request is a gRPC frame asking for terms of protocol MuSig2 (11)
  return req.end(termsRequest);
});

// A Loop server for an LND gives swap terms with and without TLS
test('Spawn a Loop server for an LND', async () => {
  const lnd = await spawnLightningDocker({generate_address: generateAddress});

  try {
    const loopServer = await spawnLoopServerDocker({
      chain_socket: lnd.chain_socket,
      lnd_cert: lnd.cert,
      lnd_docker_host: lnd.docker_host,
      lnd_macaroon: lnd.macaroon,
    });

    try {
      const ca = Buffer.from(loopServer.cert, 'base64');

      const plain = await getTerms({socket: loopServer.socket});
      const secure = await getTerms({ca, socket: loopServer.tls_socket});

      equal(plain.status, grpcOk, 'The Loop server gives swap terms');
      equal(secure.status, grpcOk, 'The TLS socket gives swap terms');

      // Terms are min and max swap amounts, then min and max CLTV deltas
      const {terms} = plain;

      const {1: minTokens, 2: maxTokens, 3: minDelta, 4: maxDelta} = terms;

      equal(maxTokens, maxSwapTokens, 'The max swap amount is as configured');
      equal(minTokens > 0 && minTokens <= maxTokens, true, 'Min amount');
      equal(minDelta > 0 && minDelta <= maxDelta, true, 'CLTV delta range');

      deepEqual(secure.terms, plain.terms, 'TLS reaches the same server');
    } finally {
      await loopServer.kill({});
    }
  } finally {
    await lnd.kill({});
  }

  return;
});
