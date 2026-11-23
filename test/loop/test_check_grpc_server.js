const {connect} = require('node:http2');
const {createServer} = require('node:http2');
const {createServer: createTcpServer} = require('node:net');
const {deepEqual} = require('node:assert').strict;
const {rejects} = require('node:assert').strict;
const test = require('node:test');

const fastForward = require('./../docker/fast_forward');
const method = require('./../../loop/check_grpc_server');

// Start a server and get the socket of the server
const startServer = server => new Promise(resolve => {
  return server.listen(0, '127.0.0.1', () => resolve(server));
});

const emptyRequest = Buffer.alloc(5);
const grpc = {':status': 200, 'content-type': 'application/grpc'};
const healthPath = '/grpc.health.v1.Health/Check';
const ignore = Function.prototype; // A no-op for errors that do not matter
const termsPath = '/looprpc.SwapServer/LoopOutTerms';
const termsRequest = Buffer.from('0000000002080b', 'hex');
const fallback = {path: termsPath, request: termsRequest};

// Frame a HealthCheckResponse with a status, as a gRPC message
const healthResponse = status => Buffer.from([0, 0, 0, 0, 2, 0x08, status]);

// Start a plain HTTP/2 server that answers one method the same way
const respondWith = args => () => {
  const server = createServer();

  server.on('stream', (stream, requestHeaders) => {
    const chunks = [];

    stream.on('data', chunk => chunks.push(chunk));

    return stream.once('end', () => {
      const isMethod = requestHeaders[':path'] === (args.path || healthPath);
      const request = Buffer.concat(chunks);

      const expected = args.request || emptyRequest;

      const isAnswered = isMethod && request.equals(expected);

      // Only a well formed request for the method gets to its handler
      if (!isAnswered) {
        return stream.respond({...grpc, 'grpc-status': '12'}, {
          endStream: true,
        });
      }

      // A trailers-only answer ends with the headers
      if (!args.trailers) {
        return stream.respond(args.headers, {endStream: true});
      }

      stream.respond(args.headers, {waitForTrailers: true});

      stream.once('wantTrailers', () => stream.sendTrailers(args.trailers));

      return stream.end(args.body);
    });
  });

  return startServer(server);
};

// A gRPC server whose health handler says it is serving
const serving = respondWith({
  body: healthResponse(1),
  headers: grpc,
  trailers: {'grpc-status': '0'},
});

// A gRPC server whose health handler says it is not serving
const notServing = respondWith({
  body: healthResponse(2),
  headers: grpc,
  trailers: {'grpc-status': '0'},
});

// A gRPC server that answers OK without a health check response
const noMessage = respondWith({
  headers: grpc,
  trailers: {'grpc-status': '0'},
});

// A gRPC server without the health service
const noHealth = respondWith({headers: {...grpc, 'grpc-status': '12'}});

// A gRPC server that is starting up says it is unavailable
const unavailable = respondWith({headers: {...grpc, 'grpc-status': '14'}});

// A gRPC server without the health service that answers swap terms
const termsOnly = respondWith({
  ...fallback,
  body: Buffer.from([0, 0, 0, 0, 2, 0x10, 1]),
  headers: grpc,
  trailers: {'grpc-status': '0'},
});

// A gRPC server without the health service that answers terms with nothing
const emptyTerms = respondWith({
  ...fallback,
  headers: grpc,
  trailers: {'grpc-status': '0'},
});

// A gRPC server without the health service that is starting up
const termsUnavailable = respondWith({
  ...fallback,
  headers: {...grpc, 'grpc-status': '14'},
});

// A gRPC server that answers with a compressed message it cannot send
const compressed = respondWith({
  body: Buffer.from([1, 0, 0, 0, 2, 0x08, 1]),
  headers: grpc,
  trailers: {'grpc-status': '0'},
});

// A gRPC server that answers with a message shorter than its stated size
const truncated = respondWith({
  body: Buffer.from([0, 0, 0, 0, 9, 0x08, 1]),
  headers: grpc,
  trailers: {'grpc-status': '0'},
});

// A gRPC server that answers with a partial message frame
const partial = respondWith({
  body: Buffer.from([0, 0]),
  headers: grpc,
  trailers: {'grpc-status': '0'},
});

// A gRPC server whose health handler fails
const failing = respondWith({headers: {...grpc, 'grpc-status': '13'}});

// A gRPC server without the health service that tells the session to go
// away after answering the health check, and that answers swap terms
const goingAway = () => {
  const server = createServer();

  server.on('stream', (stream, headers) => {
    // Exit early when answering swap terms
    if (headers[':path'] === termsPath) {
      stream.respond(grpc, {waitForTrailers: true});

      stream.once('wantTrailers', () => {
        return stream.sendTrailers({'grpc-status': '0'});
      });

      return stream.end(Buffer.from([0, 0, 0, 0, 2, 0x10, 1]));
    }

    stream.respond({...grpc, 'grpc-status': '12'}, {endStream: true});

    // The session is told to go away once the health check is answered
    return stream.session.goaway();
  });

  return startServer(server);
};

// An HTTP/2 server that is not a gRPC server
const notGrpc = respondWith({headers: {':status': 404}});

// A server that says it is gRPC but has no gRPC status
const noStatus = respondWith({headers: grpc, trailers: {'x-other': '1'}});

// Start an HTTP/2 server that never answers requests
const silent = () => startServer(createServer());

// Start a TCP server that drops connections right away
const dropping = () => startServer(createTcpServer(n => n.destroy()));

// Start a server, check it with a fast clock, then stop the server
const checkServer = async args => {
  const started = !args.server ? undefined : await args.server();

  args.context.after(() => !!started && started.close() && started.unref());

  const port = !started ? undefined : started.address().port;

  const address = !started ? args.socket : `127.0.0.1:${port}`;

  const run = () => method({fallback: args.fallback, socket: address});

  return await fastForward({run, context: args.context});
};

const tests = [
  {
    args: {server: serving},
    description: 'A server whose health handler says it is serving is up',
  },
  {
    args: {fallback, server: serving},
    description: 'A server with the health service is up with a fallback',
  },
  {
    args: {fallback, server: termsOnly},
    description: 'A server without the health service is up by its fallback',
  },
  {
    args: {fallback, server: goingAway},
    description: 'A fallback method is called after the session goes away',
  },
  {
    args: {fallback, server: emptyTerms},
    description: 'A fallback answer without a response message is not up',
    error: [503, 'ExpectedFallbackResponseFromGrpcServer'],
  },
  {
    args: {fallback, server: termsUnavailable},
    description: 'An unavailable fallback method is not up',
    error: [503, 'GrpcServerIsUnavailable'],
  },
  {
    args: {fallback: {...fallback, path: '/a.B/C'}, server: noHealth},
    description: 'A server without health or the fallback method is not up',
    error: [503, 'ExpectedHealthServiceOnGrpcServer'],
  },
  {
    args: {fallback: {request: termsRequest}, socket: '127.0.0.1:1'},
    description: 'A fallback method path is expected',
    error: [400, 'ExpectedFallbackMethodPathToCheckGrpcServer'],
  },
  {
    args: {fallback: {path: termsPath}, socket: '127.0.0.1:1'},
    description: 'A fallback request is expected',
    error: [400, 'ExpectedFallbackRequestToCheckGrpcServer'],
  },
  {
    args: {server: compressed},
    description: 'A compressed health check response is not understood',
    error: [503, 'ExpectedResponseMessageFromGrpcServer'],
  },
  {
    args: {server: truncated},
    description: 'A health check response shorter than its size is not up',
    error: [503, 'ExpectedResponseMessageFromGrpcServer'],
  },
  {
    args: {server: partial},
    description: 'A partial health check response frame is not up',
    error: [503, 'ExpectedResponseMessageFromGrpcServer'],
  },
  {
    args: {server: failing},
    description: 'A health handler that fails is not up',
    error: [503, 'UnexpectedGrpcStatusFromGrpcServer', {status: '13'}],
  },
  {
    args: {server: notServing},
    description: 'A server whose health handler is not serving is not up',
    error: [503, 'ExpectedServingStatusFromGrpcServer'],
  },
  {
    args: {server: noMessage},
    description: 'An OK answer without a health check response is not up',
    error: [503, 'ExpectedServingStatusFromGrpcServer'],
  },
  {
    args: {server: noHealth},
    description: 'A gRPC server without the health service is not up',
    error: [503, 'ExpectedHealthServiceOnGrpcServer'],
  },
  {
    args: {server: unavailable},
    description: 'A gRPC server that is unavailable is not up',
    error: [503, 'GrpcServerIsUnavailable'],
  },
  {
    args: {server: notGrpc},
    description: 'An HTTP/2 server that is not a gRPC server is not up',
    error: [503, 'ExpectedGrpcAnswerFromGrpcServer'],
  },
  {
    args: {server: noStatus},
    description: 'A gRPC answer without a gRPC status is not up',
    error: [503, 'ExpectedGrpcStatusFromGrpcServer'],
  },
  {
    args: {server: dropping},
    description: 'A server that drops connections is not up',
    error: [503, 'FailedToGetAnswerFromGrpcServer'],
  },
  {
    args: {server: silent},
    description: 'A server that does not answer in time is not up',
    error: [503, 'FailedToGetAnswerFromGrpcServer'],
  },
  {
    args: {socket: 'not a socket'},
    description: 'A socket that is not valid is an error',
    error: {code: 'ERR_INVALID_URL'},
  },
  {
    args: {},
    description: 'A socket is expected',
    error: [400, 'ExpectedSocketToCheckGrpcServer'],
  },
];

// Opening a request throws on some Node versions, as after a go away
test('A request that throws when it is opened is an error', async t => {
  // Errors of the session do not matter, it is only used for its type
  const session = connect('http://127.0.0.1:1').on('error', ignore);
  const sessionType = Object.getPrototypeOf(session);

  session.destroy();

  const {request} = sessionType;

  // Opening the fallback method request throws, the way Node 22.0.0 does
  t.mock.method(sessionType, 'request', function (headers) {
    if (headers[':path'] === termsPath) {
      throw new Error('ERR_HTTP2_GOAWAY_SESSION');
    }

    return request.apply(this, arguments);
  });

  const check = checkServer({fallback, context: t, server: termsOnly});

  return await rejects(check, {message: 'ERR_HTTP2_GOAWAY_SESSION'});
});

tests.forEach(({args, description, error}) => {
  return test(description, async t => {
    if (!!error) {
      return await rejects(checkServer({...args, context: t}), error);
    }

    return deepEqual(await checkServer({...args, context: t}), undefined);
  });
});
