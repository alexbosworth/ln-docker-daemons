const {connect} = require('node:http2');

const asyncAuto = require('async/auto');
const asyncify = require('async/asyncify');
const {returnResult} = require('asyncjs-util');

const {concat} = Buffer;
const emptyRequest = Buffer.alloc(5); // Uncompressed frame, zero length body
const frameHeaderBytes = 5;
const grpcContentType = 'application/grpc';
const healthPath = '/grpc.health.v1.Health/Check';
const ignore = () => {};
const isGrpcAnswer = (code, type) => code === 200 && isGrpcType.test(type);
const isGrpcType = /^application\/grpc(\+|;|$)/;
const okStatus = '0';
const servingStatus = 1;
const statusFieldKey = 0x08; // Field 1, varint wire type
const timeoutMs = 1000 * 5;
const unavailableStatus = '14';
const unimplementedStatus = '12';

// Read one uncompressed gRPC message out of a response body, if there is one
const readMessage = body => {
  // Exit early when there is no message, as in an answer with a failure
  if (!body.length) {
    return {};
  }

  // A message has an uncompressed flag and a size before its bytes
  if (body.length < frameHeaderBytes || body[0] !== 0) {
    return {is_invalid: true};
  }

  const message = body.subarray(frameHeaderBytes);

  // The size says how many bytes the one message has
  if (message.length !== body.readUInt32BE(1)) {
    return {is_invalid: true};
  }

  return {message};
};

// Start a call of a unary gRPC method, to wait on its status and message
//
// Opening a request throws on some Node versions, as when the session has
// been told to go away, so the call is started in an asyncify step
const startCall = args => {
  const chunks = [];
  const outcome = {};

  const req = args.session.request({
    ':method': 'POST',
    ':path': args.path,
    'content-type': grpcContentType,
    te: 'trailers',
  });

  // A request that is not answered in time is given up on
  const timer = setTimeout(() => req.close(), timeoutMs);

  // The call is finished with once, whatever the outcome
  const finished = (err, res) => {
    clearTimeout(timer);

    req.removeListener('close', failed);

    outcome.result = [err, res];

    return !!outcome.cbk && outcome.cbk(err, res);
  };

  // A request that closes without a gRPC status is a failure
  const failed = () => finished([503, 'FailedToGetAnswerFromGrpcServer']);

  // A gRPC status means a gRPC server answered
  const answered = status => {
    const read = readMessage(concat(chunks));

    if (!!read.is_invalid) {
      return finished([503, 'ExpectedResponseMessageFromGrpcServer']);
    }

    return finished(null, {status, message: read.message});
  };

  // Failures close the request, so they are handled when it closes
  req.on('error', ignore);

  req.once('close', failed);

  req.on('data', chunk => chunks.push(chunk));

  req.once('response', headers => {
    const contentType = headers['content-type'] || String();

    // Only a gRPC server answers with a 200 and a gRPC content type
    if (!isGrpcAnswer(headers[':status'], contentType)) {
      return finished([503, 'ExpectedGrpcAnswerFromGrpcServer']);
    }

    // A trailers-only answer has its gRPC status in the headers
    if (headers['grpc-status'] !== undefined) {
      return answered(headers['grpc-status']);
    }

    // Otherwise the gRPC status comes in the trailers, after the body
    return req.once('trailers', trailers => {
      if (trailers['grpc-status'] === undefined) {
        return finished([503, 'ExpectedGrpcStatusFromGrpcServer']);
      }

      return answered(trailers['grpc-status']);
    });
  });

  req.end(args.request);

  return {
    // Wait for the outcome of the call, which may already be known
    wait: cbk => {
      // Exit early when the call is already finished
      if (!!outcome.result) {
        return cbk(...outcome.result);
      }

      outcome.cbk = cbk;

      return;
    },
  };
};

// Connect to a server, which throws for a socket that is not valid
const connectTo = socket => {
  const connection = {};
  const session = connect(`http://${socket}`);

  // A session closed by a go away can leave its socket open, so it is kept
  session.once('connect', (connected, socket) => connection.socket = socket);

  // Failures to connect close the requests, so they are handled there
  session.on('error', ignore);

  return {
    session,
    close: () => {
      session.destroy();

      return !!connection.socket && connection.socket.destroy();
    },
  };
};

/** Check that a gRPC server without TLS is ready to answer requests

  The standard gRPC health check is called, and the server is ready when the
  health handler answers OK with a SERVING status.

  The health service is optional in gRPC servers. When a fallback method is
  given, a server without the health service is ready when that method
  answers OK with a response message.

  {
    [fallback]: {
      path: <Unary Method Path String>
      request: <Framed gRPC Request Message Buffer Object>
    }
    socket: <gRPC Server Host:Port String>
  }

  @returns via cbk or Promise
*/
module.exports = (args, cbk) => {
  return new Promise((resolve, reject) => {
    return asyncAuto({
      // Check arguments
      validate: cbk => {
        if (!!args.fallback && !args.fallback.path) {
          return cbk([400, 'ExpectedFallbackMethodPathToCheckGrpcServer']);
        }

        if (!!args.fallback && !Buffer.isBuffer(args.fallback.request)) {
          return cbk([400, 'ExpectedFallbackRequestToCheckGrpcServer']);
        }

        if (!args.socket) {
          return cbk([400, 'ExpectedSocketToCheckGrpcServer']);
        }

        return cbk();
      },

      // Connect to the server for the health check
      healthSession: ['validate', asyncify(({}) => connectTo(args.socket))],

      // Start the health check of the server
      healthCall: ['healthSession', asyncify(({healthSession}) => {
        return startCall({
          path: healthPath,
          request: emptyRequest,
          session: healthSession.session,
        });
      })],

      // Get the answer of the health check
      health: ['healthCall', ({healthCall}, cbk) => healthCall.wait(cbk)],

      // Connect again for the fallback method, as the server may have told
      // the health check session to go away
      fallbackSession: ['health', asyncify(({health}) => {
        // Exit early when the health service answered
        if (health.status !== unimplementedStatus || !args.fallback) {
          return;
        }

        return connectTo(args.socket);
      })],

      // Start the fallback method when the server has no health service
      fallbackCall: ['fallbackSession', asyncify(({fallbackSession}) => {
        // Exit early when there is no fallback method to call
        if (!fallbackSession) {
          return;
        }

        return startCall({
          path: args.fallback.path,
          request: args.fallback.request,
          session: fallbackSession.session,
        });
      })],

      // Get the answer of the fallback method
      fallback: ['fallbackCall', ({fallbackCall}, cbk) => {
        // Exit early when the fallback method was not called
        if (!fallbackCall) {
          return cbk();
        }

        return fallbackCall.wait(cbk);
      }],

      // Check that the answer says the server is ready
      ready: ['fallback', 'health', ({fallback, health}, cbk) => {
        const answer = fallback || health;

        // An unavailable server is not ready yet
        if (answer.status === unavailableStatus) {
          return cbk([503, 'GrpcServerIsUnavailable']);
        }

        // Exit early when no method shows that the server is ready
        if (answer.status === unimplementedStatus) {
          return cbk([503, 'ExpectedHealthServiceOnGrpcServer']);
        }

        if (answer.status !== okStatus) {
          return cbk([503, 'UnexpectedGrpcStatusFromGrpcServer', {
            status: answer.status,
          }]);
        }

        // A fallback method shows the server is ready with any response
        if (!!fallback && !fallback.message) {
          return cbk([503, 'ExpectedFallbackResponseFromGrpcServer']);
        }

        // Exit early when the fallback method answered
        if (!!fallback) {
          return cbk();
        }

        const {message} = health;

        // Statuses are small enum values, so they are a single varint byte
        const isServing = !!message &&
          message.length === 2 &&
          message[0] === statusFieldKey &&
          message[1] === servingStatus;

        if (!isServing) {
          return cbk([503, 'ExpectedServingStatusFromGrpcServer']);
        }

        return cbk();
      }],
    },
    (err, res) => {
      const {fallbackSession, healthSession} = res || {};

      const sessions = [healthSession, fallbackSession];

      // The sessions are closed whether the server is ready or not
      sessions.filter(n => !!n).forEach(n => n.close());

      return returnResult({reject, resolve}, cbk)(err);
    });
  });
};
