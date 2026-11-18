const {connect} = require('node:net');
const {createServer} = require('node:tls');

const asyncAuto = require('async/auto');
const asyncify = require('async/asyncify');
const {returnResult} = require('asyncjs-util');

const alpnProtocols = ['h2'];
const ipv4Loopback = '127.0.0.1';
const ipv6Loopback = '::1';
const maxPortTries = 10;
const noIpv6Codes = ['EADDRNOTAVAIL', 'EAFNOSUPPORT'];
const portInUseCode = 'EADDRINUSE';
const randomPort = 0;

// Listen on a port and host, passing back a listen failure as an error
//
// A callback passed to listen stays registered when listening fails, and a
// later listen would call it, so both outcomes are listened for here and
// each one removes the listener for the other
const listen = (args, cbk) => {
  const failed = err => {
    args.server.removeListener('listening', listening);

    return cbk(err);
  };

  const listening = () => {
    args.server.removeListener('error', failed);

    return cbk();
  };

  args.server.once('error', failed);
  args.server.once('listening', listening);

  return args.server.listen(args.port, args.host);
};

// Listen on the same port on both loopback addresses, so localhost reaches
// only the proxy, whichever loopback address localhost resolves to
const listenOnLoopbacks = (args, cbk) => {
  return listen({
    host: ipv4Loopback,
    port: randomPort,
    server: args.ipv4,
  },
  err => {
    if (!!err) {
      return cbk([503, 'FailedToStartTlsProxy', {err}]);
    }

    const {port} = args.ipv4.address();

    return listen({port, host: ipv6Loopback, server: args.ipv6}, err => {
      // Exit early when the proxy listens on both loopback addresses
      if (!err) {
        return cbk(null, {port, is_ipv6: true});
      }

      // Exit early when there is no IPv6 loopback, so nothing is on ::1
      if (noIpv6Codes.includes(err.code)) {
        return cbk(null, {port});
      }

      return args.ipv4.close(() => {
        // Another service has the port on ::1, so try a different port
        if (err.code === portInUseCode && args.tries > 1) {
          return listenOnLoopbacks({...args, tries: args.tries - 1}, cbk);
        }

        if (err.code === portInUseCode) {
          return cbk([503, 'FailedToFindPortFreeOnBothLoopbackAddresses']);
        }

        return cbk([503, 'FailedToStartTlsProxy', {err}]);
      });
    });
  });
};

/** Start a TLS server on localhost that passes connections on to a plain port

  The TLS server listens on the same port on 127.0.0.1 and, when there is an
  IPv6 loopback, on ::1, so a localhost socket always reaches the TLS server

  {
    cert: <PEM Encoded Certificate String>
    key: <PEM Encoded Private Key String>
    port: <Plain Connection Port Number>
  }

  @returns via cbk or Promise
  {
    close: <Close Proxy Function> ({}, [cbk]) => <Closed Promise>
    port: <TLS Port Number>
  }
*/
module.exports = (args, cbk) => {
  return new Promise((resolve, reject) => {
    return asyncAuto({
      // Check arguments
      validate: cbk => {
        if (!args.cert) {
          return cbk([400, 'ExpectedCertificateToStartTlsProxy']);
        }

        if (!args.key) {
          return cbk([400, 'ExpectedPrivateKeyToStartTlsProxy']);
        }

        if (!args.port) {
          return cbk([400, 'ExpectedPlainPortToStartTlsProxy']);
        }

        return cbk();
      },

      // Make the TLS servers, which throws for a cert or key that is not valid
      tlsServers: ['validate', asyncify(({}) => {
        const sockets = new Set();

        // Open connections are tracked so that closing ends them
        const track = socket => {
          sockets.add(socket);

          return socket.once('close', () => sockets.delete(socket));
        };

        // Connections negotiate HTTP/2, as gRPC clients do
        const options = {
          ALPNProtocols: alpnProtocols,
          cert: args.cert,
          key: args.key,
        };

        // Each TLS connection is passed on to the plain port
        const proxy = secure => {
          // The plain port is published on IPv4 loopback, not on ::1
          const plain = connect(args.port, ipv4Loopback);

          track(plain);

          // A failure on either side of the connection ends the other side
          secure.on('error', () => plain.destroy());
          plain.on('error', () => secure.destroy());

          return secure.pipe(plain).pipe(secure);
        };

        const ipv4 = createServer(options, proxy);
        const ipv6 = createServer(options, proxy);

        // Connections are tracked before their TLS handshakes are done
        ipv4.on('connection', socket => track(socket));
        ipv6.on('connection', socket => track(socket));

        return {ipv4, ipv6, sockets};
      })],

      // Listen for connections on localhost
      proxy: ['tlsServers', ({tlsServers}, cbk) => {
        const {ipv4, ipv6, sockets} = tlsServers;

        return listenOnLoopbacks({
          ipv4,
          ipv6,
          tries: maxPortTries,
        },
        (err, res) => {
          if (!!err) {
            return cbk(err);
          }

          const servers = !!res.is_ipv6 ? [ipv4, ipv6] : [ipv4];

          return cbk(null, {
            close: ({}, cbk) => new Promise((resolve, reject) => {
              const closed = returnResult({reject, resolve}, cbk);

              sockets.forEach(socket => socket.destroy());

              const closing = servers.map(server => {
                return new Promise(done => server.close(() => done()));
              });

              return Promise.all(closing).then(() => closed());
            }),
            port: res.port,
          });
        });
      }],
    },
    returnResult({reject, resolve, of: 'proxy'}, cbk));
  });
};
