const {connect} = require('node:http2');
const {createServer} = require('node:http2');
const {deepEqual} = require('node:assert').strict;
const {rejects} = require('node:assert').strict;
const net = require('node:net');
const test = require('node:test');
const tls = require('node:tls');

const makeSelfSignedCert = require('./../../tls/make_self_signed_cert');
const method = require('./../../tls/start_tls_proxy');

const {cert, key} = makeSelfSignedCert({});

// Start a plain HTTP/2 server that answers every request like a gRPC server
const startPlainServer = () => new Promise(resolve => {
  const server = createServer();

  server.on('stream', stream => stream.respond({
    ':status': 200,
    'content-type': 'application/grpc',
    'grpc-status': '12',
  },
  {endStream: true}));

  // Listen on IPv4 loopback only, the way Docker publishes container ports
  return server.listen(0, '127.0.0.1', () => resolve(server));
});

// Make an HTTP/2 request through the proxy, trusting the proxy certificate
const requestThrough = args => new Promise((resolve, reject) => {
  const session = connect(`https://127.0.0.1:${args.port}`, {ca: cert});

  session.once('error', reject);

  const req = session.request({':method': 'POST', ':path': '/a.B/C'});

  req.once('response', headers => {
    session.close();

    return resolve({
      alpn: session.alpnProtocol,
      grpc_status: headers['grpc-status'],
    });
  });

  return req.end();
});

// Open a TLS connection to the proxy and see it end when the proxy closes
const endedByClose = args => new Promise(resolve => {
  const socket = tls.connect({
    ca: cert,
    ALPNProtocols: ['h2'],
    host: '127.0.0.1',
    port: args.proxy.port,
  });

  socket.once('secureConnect', () => args.proxy.close({}));

  socket.on('error', () => {});

  return socket.once('close', () => resolve(true));
});

// Start a proxy to a plain server, use it, then stop both
const useProxy = async args => {
  const server = await startPlainServer();

  const proxy = await method({port: server.address().port, ...args.args});

  const requested = await requestThrough({port: proxy.port});

  const isEnded = await endedByClose({proxy});

  await new Promise(resolve => server.close(resolve));

  return {...requested, is_ended: isEnded};
};

const tests = [
  {
    args: {cert, key},
    description: 'HTTP/2 over TLS reaches a server that does not use TLS',
    expected: {alpn: 'h2', grpc_status: '12', is_ended: true},
  },
  {
    args: {key, cert: undefined},
    description: 'A certificate is expected',
    error: [400, 'ExpectedCertificateToStartTlsProxy'],
  },
  {
    args: {cert, key: undefined},
    description: 'A private key is expected',
    error: [400, 'ExpectedPrivateKeyToStartTlsProxy'],
  },
  {
    args: {cert, key, port: undefined},
    description: 'A plain port is expected',
    error: [400, 'ExpectedPlainPortToStartTlsProxy'],
  },
];

tests.forEach(({args, description, error, expected}) => {
  return test(description, async () => {
    if (!!error) {
      return await rejects(method({port: 1, ...args}), error);
    }

    return deepEqual(await useProxy({args}), expected);
  });
});

// A connection through the proxy ends when the plain server is not there
test('A TLS connection ends when the plain port refuses it', async () => {
  const server = await startPlainServer();
  const {port} = server.address();

  // Stop the plain server so that its port refuses connections
  await new Promise(resolve => server.close(resolve));

  const proxy = await method({cert, key, port});

  const isEnded = await new Promise(resolve => {
    const socket = tls.connect({
      ca: cert,
      ALPNProtocols: ['h2'],
      host: '127.0.0.1',
      port: proxy.port,
    });

    socket.on('error', () => {});

    return socket.once('close', () => resolve(true));
  });

  await proxy.close({});

  return deepEqual(isEnded, true);
});

// A connection to the plain server ends when the TLS client goes away
test('The plain connection ends when the TLS client resets', async () => {
  const server = await startPlainServer();

  // The proxy connects to the plain server, and that connection is watched
  const plainConnected = new Promise(resolve => {
    return server.once('connection', socket => resolve(socket));
  });

  const proxy = await method({cert, key, port: server.address().port});

  // TLS runs over a TCP connection that can be reset
  const tcp = net.connect(proxy.port, '127.0.0.1');

  const socket = tls.connect({
    ca: cert,
    ALPNProtocols: ['h2'],
    host: '127.0.0.1',
    socket: tcp,
  });

  socket.on('error', () => {});

  const plain = await plainConnected;

  const plainClosed = new Promise(resolve => plain.once('close', resolve));

  // Reset the connection rather than ending it, so the proxy sees an error
  tcp.resetAndDestroy();

  await plainClosed;

  await proxy.close({});

  await new Promise(resolve => server.close(resolve));

  return deepEqual(plain.destroyed, true);
});

// Make the TLS server listen fail on ::1 with an error code, some times
const failIpv6Listen = args => {
  const {listen} = net.Server.prototype;
  const listens = [];

  args.context.mock.method(net.Server.prototype, 'listen', function (...arg) {
    const [, host] = arg;

    listens.push(host);

    const ipv6Listens = listens.filter(n => n === '::1').length;

    // Listening on ::1 fails the given number of times
    if (host === '::1' && ipv6Listens <= args.times) {
      const err = Object.assign(new Error(args.code), {code: args.code});

      process.nextTick(() => this.emit('error', err));

      return this;
    }

    return listen.apply(this, arg);
  });

  return listens;
};

// Use a proxy that was started with ::1 listening failing
const proxyWithIpv6Failing = async args => {
  const server = await startPlainServer();

  const listens = failIpv6Listen(args);

  const proxy = await method({cert, key, port: server.address().port});

  const requested = await requestThrough({port: proxy.port});

  await proxy.close({});

  await new Promise(resolve => server.close(resolve));

  return {listens, grpc_status: requested.grpc_status};
};

// A TLS client reaches the proxy over the IPv6 loopback too
test('The proxy is reached over the IPv6 loopback', async t => {
  const hasIpv6 = await new Promise(resolve => {
    const probe = net.createServer();

    probe.once('error', () => resolve(false));

    return probe.listen(0, '::1', () => probe.close(() => resolve(true)));
  });

  // Exit early when this machine has no IPv6 loopback
  if (!hasIpv6) {
    return t.skip('No IPv6 loopback');
  }

  const server = await startPlainServer();

  const proxy = await method({cert, key, port: server.address().port});

  const status = await new Promise((resolve, reject) => {
    const session = connect(`https://[::1]:${proxy.port}`, {ca: cert});

    session.once('error', reject);

    const req = session.request({':method': 'POST', ':path': '/a.B/C'});

    req.once('response', headers => {
      session.close();

      return resolve(headers['grpc-status']);
    });

    return req.end();
  });

  await proxy.close({});

  await new Promise(resolve => server.close(resolve));

  return deepEqual(status, '12');
});

test('Another port is used when the port is taken on ::1', async t => {
  const res = await proxyWithIpv6Failing({
    code: 'EADDRINUSE',
    context: t,
    times: 1,
  });

  // The proxy moved to another port after the port was taken on ::1
  return deepEqual(res, {
    grpc_status: '12',
    listens: ['127.0.0.1', '::1', '127.0.0.1', '::1'],
  });
});

test('The proxy listens on 127.0.0.1 alone without IPv6', async t => {
  const res = await proxyWithIpv6Failing({
    code: 'EADDRNOTAVAIL',
    context: t,
    times: 1,
  });

  return deepEqual(res, {grpc_status: '12', listens: ['127.0.0.1', '::1']});
});

test('A port that is always taken on ::1 is an error', async t => {
  const server = await startPlainServer();

  failIpv6Listen({code: 'EADDRINUSE', context: t, times: Infinity});

  await rejects(
    method({cert, key, port: server.address().port}),
    [503, 'FailedToFindPortFreeOnBothLoopbackAddresses']
  );

  return await new Promise(resolve => server.close(resolve));
});

test('An unexpected failure to listen on ::1 is an error', async t => {
  const server = await startPlainServer();

  failIpv6Listen({code: 'EACCES', context: t, times: 1});

  await rejects(method({cert, key, port: server.address().port}), err => {
    deepEqual(err.slice(0, 2), [503, 'FailedToStartTlsProxy']);

    return true;
  });

  return await new Promise(resolve => server.close(resolve));
});

// A real collision on ::1 moves the proxy to another port, and it starts once
test('A port that is really taken on ::1 moves the proxy', async t => {
  // Take a port on ::1, the way another service could
  const taken = await new Promise(resolve => {
    const blocker = net.createServer();

    blocker.once('error', () => resolve());

    return blocker.listen(0, '::1', () => resolve(blocker));
  });

  // Exit early when this machine has no IPv6 loopback
  if (!taken) {
    return t.skip('No IPv6 loopback');
  }

  const server = await startPlainServer();
  const takenPort = taken.address().port;
  const {listen} = net.Server.prototype;
  const listens = [];

  // The first listen on 127.0.0.1 gets the port that is taken on ::1
  t.mock.method(net.Server.prototype, 'listen', function (...arg) {
    const [port, host] = arg;

    listens.push(host);

    if (host === '127.0.0.1' && listens.length === 1) {
      return listen.call(this, takenPort, host, ...arg.slice(2));
    }

    return listen.call(this, port, host, ...arg.slice(2));
  });

  const proxy = await method({cert, key, port: server.address().port});

  t.mock.restoreAll();

  const requested = await requestThrough({port: proxy.port});

  // Give a stale listen callback a chance to call back a second time
  await new Promise(resolve => setImmediate(resolve));

  await proxy.close({});

  await new Promise(resolve => server.close(resolve));
  await new Promise(resolve => taken.close(resolve));

  return deepEqual({
    grpc_status: requested.grpc_status,
    is_moved: proxy.port !== takenPort,
    listens: listens.filter(n => n === '127.0.0.1' || n === '::1'),
  },
  {
    grpc_status: '12',
    is_moved: true,
    listens: ['127.0.0.1', '::1', '127.0.0.1', '::1'],
  });
});
