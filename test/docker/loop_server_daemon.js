const {createServer} = require('node:http2');

const grpcHeaders = {':status': 200, 'content-type': 'application/grpc'};
const healthPath = '/grpc.health.v1.Health/Check';
const rpcPort = '11009/tcp';
const servingResponse = Buffer.from([0, 0, 0, 0, 2, 0x08, 1]); // SERVING
const termsPath = '/looprpc.SwapServer/LoopOutTerms';
const termsResponse = Buffer.from([0, 0, 0, 0, 2, 0x10, 1]); // Min amount
const unimplemented = {...grpcHeaders, 'grpc-status': '12'};

/** Make a fake Docker daemon starter that runs a fake Loop server

  {
    [is_silent]: <Close Requests Without Answers Bool>
    [is_without_health]: <Server Has No Health Service Bool>
  }

  @returns
  <Start Daemon Function> ({}) => <Started Daemon Promise>
*/
module.exports = args => {
  return async ({}) => {
    const server = createServer();

    // Health checks and swap terms are answered, other methods are missing
    server.on('stream', (stream, headers) => {
      // Exit early when the server closes requests without an answer
      if (!!args.is_silent) {
        return stream.close();
      }

      const path = headers[':path'];

      const isHealth = path === healthPath && !args.is_without_health;
      const isTerms = path === termsPath;

      // Exit early when the method is not served
      if (!isHealth && !isTerms) {
        return stream.respond(unimplemented, {endStream: true});
      }

      stream.respond(grpcHeaders, {waitForTrailers: true});

      stream.once('wantTrailers', () => {
        return stream.sendTrailers({'grpc-status': '0'});
      });

      return stream.end(isHealth ? servingResponse : termsResponse);
    });

    // Listen on IPv4 loopback only, the way Docker publishes container ports
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));

    return {
      files: {},
      kill: () => new Promise(resolve => server.close(resolve)),
      ports: {[rpcPort]: server.address().port},
    };
  };
};
