const http = require('node:http');
const https = require('node:https');
const {join} = require('node:path');
const {mkdtempSync} = require('node:fs');
const net = require('node:net');
const {rm} = require('node:fs');
const {tmpdir} = require('node:os');
const tls = require('node:tls');

const asyncAuto = require('async/auto');
const asyncify = require('async/asyncify');
const Dockerode = require('dockerode');
const {returnResult} = require('asyncjs-util');

const proxyAddress = require('./proxy_address');

const isCreatePath = n => createPath.test(n);
const createPath = /^\/(v[\d.]+\/)?(containers|networks)\/create(\?|$)/;
const directoryPrefix = 'ldd-'; // Kept short for the socket path limit
const {entries} = Object;
const {fromEntries} = Object;
const hopHeaders = ['connection', 'keep-alive', 'proxy-connection'];
const ignore = Function.prototype; // A no-op for errors that do not matter
const isHeaderName = (_, i) => !(i % 2);
const refused = {message: 'Docker objects are not made while cleaning up'};
const {stringify} = JSON;
const trailingSlash = /\/$/;
const unreachable = [
  'HTTP/1.1 502 Bad Gateway',
  'Connection: close',
  'Content-Type: application/json',
  '',
  '',
].join('\r\n');

// Open a raw connection to Docker, for a request that takes it over
const connectRaw = args => {
  // Exit early when Docker is reached over a socket
  if (!!args.socket_path) {
    return net.connect(args.socket_path);
  }

  // Exit early when Docker is reached over plain TCP
  if (args.modem.protocol !== 'https') {
    return net.connect(args.modem.port, args.modem.host);
  }

  return tls.connect({
    ca: args.modem.ca,
    cert: args.modem.cert,
    host: args.modem.host,
    key: args.modem.key,
    port: args.modem.port,
  });
};

// Headers without those that only apply to one connection, so that a
// caller's connection never decides how the proxy talks to Docker
const endToEndHeaders = headers => {
  const named = (headers.connection || '').split(',').map(n => n.trim());

  const hop = hopHeaders.concat(named.map(n => n.toLowerCase()));

  const kept = entries(headers).filter(([name]) => !hop.includes(name));

  return fromEntries(kept);
};

// The request line and headers of a request, as the caller sent them
const requestHead = args => {
  const {rawHeaders} = args.req;

  const headers = rawHeaders.filter(isHeaderName).map((name, i) => {
    return `${name}: ${rawHeaders[i * 2 + 1]}\r\n`;
  });

  const path = `${args.prefix}${args.req.url}`;

  const line = `${args.req.method} ${path} HTTP/${args.req.httpVersion}`;

  return `${line}\r\n${headers.join('')}\r\n`;
};

/** Start a proxy to Docker that can stop new containers and networks

  {}

  @returns via cbk or Promise
  {
    close: ({}, [cbk]) => <Stop the Proxy Promise>
    host: <Proxy Docker Host String>
    stop: ({}, [cbk]) => <Refuse Creates, Wait For Creates Going On Promise>
  }
*/
module.exports = (args, cbk) => {
  return new Promise((resolve, reject) => {
    return asyncAuto({
      // Find the Docker that requests go to, which throws for bad settings
      modem: asyncify(() => {
        try {
          return new Dockerode({}).modem;
        } catch (err) {
          throw [400, 'ExpectedValidDockerHostToProxyDocker', {err}];
        }
      }),

      // Check that Docker is reached in a way that can be proxied
      validate: ['modem', ({modem}, cbk) => {
        if (modem.protocol === 'ssh') {
          return cbk([400, 'ExpectedDockerHostThatIsNotSshToProxyDocker']);
        }

        return cbk();
      }],

      // Find the socket of a Docker reached over a socket
      socketPath: ['validate', ({modem}, cbk) => {
        // Docker reached over TCP has no socket, and no promise of one
        const path = modem.getSocketPath();

        // Exit early when Docker is not reached over a socket
        if (!path) {
          return cbk();
        }

        return path.then(path => cbk(null, path));
      }],

      // Make a directory that only this user can use, to listen in
      directory: ['validate', asyncify(({}) => {
        try {
          return mkdtempSync(join(tmpdir(), directoryPrefix));
        } catch (err) {
          throw [503, 'UnexpectedErrorMakingDockerProxyDirectory', {err}];
        }
      })],

      // Start the proxy, which only processes of this user can reach
      proxy: [
        'directory',
        'modem',
        'socketPath',
        ({directory, modem, socketPath}, cbk) =>
      {
        const address = proxyAddress({directory, platform: process.platform});

        // A socket path that is too long could be cut short, out of the dir
        if (address.is_too_long) {
          return rm(directory, {force: true, recursive: true}, () => {
            return cbk([503, 'ExpectedShorterTempDirectoryForDockerProxy']);
          });
        }

        const creates = {pending: 0, waiting: []};
        const prefix = (modem.pathPrefix || '/').replace(trailingSlash, '');
        const request = modem.protocol === 'https' ? https : http;

        // Connections to Docker are kept open between requests: a request
        // sent as the last on its connection can be dropped by Docker
        const agent = new request.Agent({keepAlive: true});

        // A create is done once Docker answers it, or cannot be reached
        const finished = () => {
          creates.pending -= 1;

          // Exit early when other creates are going on
          if (!!creates.pending) {
            return;
          }

          return creates.waiting.splice(0).forEach(waiting => waiting());
        };

        const server = http.createServer((req, res) => {
          const isCreate = req.method === 'POST' && isCreatePath(req.url);

          // Exit early when a clean up stopped making Docker objects
          if (isCreate && !!creates.is_stopped) {
            res.writeHead(503, {'Content-Type': 'application/json'});

            return res.end(stringify(refused));
          }

          creates.pending += isCreate ? 1 : 0;

          const upstream = request.request({
            agent,
            ca: modem.ca,
            cert: modem.cert,
            headers: endToEndHeaders(req.headers),
            host: modem.host,
            key: modem.key,
            method: req.method,
            path: `${prefix}${req.url}`,
            port: modem.port,
            socketPath,
          },
          response => {
            const headers = endToEndHeaders(response.headers);

            res.writeHead(response.statusCode, headers);

            // Send the headers now, as Docker does, before a body that can
            // take a long time, like a wait for a container to exit
            res.flushHeaders();

            // Read the whole answer, even once the caller has gone away
            res.once('close', () => response.resume());

            // An answer that Docker cuts short is cut short for the caller
            response.once('error', () => res.destroy());

            return response.pipe(res);
          });

          // A create is finished when Docker is done answering it
          if (isCreate) {
            upstream.once('close', finished);
          }

          // Docker that cannot be reached is a failure to answer
          upstream.once('error', err => {
            res.writeHead(502, {'Content-Type': 'application/json'});

            return res.end(stringify({message: err.message}));
          });

          // A request stops when its caller goes away, unless it is a create
          // that Docker got all of, which Docker has to answer to know of
          res.once('close', () => {
            // Exit early when the answer was all sent
            if (res.writableFinished) {
              return;
            }

            // Exit early when Docker can make an object from what it got
            if (isCreate && req.complete) {
              return;
            }

            return upstream.destroy();
          });

          return req.pipe(upstream);
        });

        const tunnels = new Set();

        // Requests that take over the connection, like exec and attach, get
        // a raw connection to Docker that passes bytes and half closes on
        server.on('upgrade', (req, socket, head) => {
          const upstream = connectRaw({modem, socket_path: socketPath});

          tunnels.add(socket);

          socket.on('error', ignore);

          // The tunnel goes once the caller has gone away for good
          socket.once('close', () => {
            tunnels.delete(socket);

            return upstream.destroy();
          });

          upstream.once('error', err => {
            // Exit early when Docker had answered, so the tunnel is cut
            if (!!upstream.bytesRead) {
              return socket.destroy();
            }

            const body = stringify({message: err.message});

            return socket.end(`${unreachable}${body}`);
          });

          upstream.write(requestHead({prefix, req}));
          upstream.write(head);

          socket.pipe(upstream);

          return upstream.pipe(socket);
        });

        // The proxy does not keep a process running by itself
        server.unref();

        // Remove the directory of a proxy that cannot listen
        server.once('error', err => {
          return rm(directory, {force: true, recursive: true}, () => {
            return cbk([503, 'UnexpectedErrorStartingDockerProxy', {err}]);
          });
        });

        return server.listen(address.path, () => {
          return cbk(null, {
            close: (args, cbk) => new Promise((resolve, reject) => {
              server.closeAllConnections();

              tunnels.forEach(tunnel => tunnel.destroy());

              agent.destroy();

              return server.close(() => {
                return rm(directory, {force: true, recursive: true}, () => {
                  return returnResult({reject, resolve}, cbk)();
                });
              });
            }),
            host: address.host,
            stop: (args, cbk) => new Promise((resolve, reject) => {
              const done = returnResult({reject, resolve}, cbk);

              creates.is_stopped = true;

              // Exit early when no creates are going on
              if (!creates.pending) {
                return done();
              }

              return creates.waiting.push(() => done());
            }),
          });
        });
      }],
    },
    returnResult({reject, resolve, of: 'proxy'}, cbk));
  });
};
