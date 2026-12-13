const {createServer} = require('node:http');
const {deepEqual} = require('node:assert').strict;
const {dirname} = require('node:path');
const {existsSync} = require('node:fs');
const http = require('node:http');
const https = require('node:https');
const {join} = require('node:path');
const {mkdirSync} = require('node:fs');
const {mkdtempSync} = require('node:fs');
const {readdirSync} = require('node:fs');
const net = require('node:net');
const {rejects} = require('node:assert').strict;
const {rmSync} = require('node:fs');
const {statSync} = require('node:fs');
const test = require('node:test');
const {tmpdir} = require('node:os');
const {writeFileSync} = require('node:fs');

const makeSelfSignedCert = require('./../../tls/make_self_signed_cert');
const method = require('./../../docker/start_docker_proxy');

const {concat} = Buffer;
const {fromEntries} = Object;
const localhost = '127.0.0.1';
const privateMode = 0o700;
const ignore = Function.prototype; // A no-op for errors that do not matter
const unixPrefix = 'unix://';
const upgraded = 'Connection: Upgrade\r\nUpgrade: tcp';
const variables = ['DOCKER_CERT_PATH', 'DOCKER_HOST', 'DOCKER_TLS_VERIFY'];

// Wait for a moment of real time
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));

// Call the proxy over the socket it listens on, as a Docker client would
const call = (proxy, args) => {
  const req = http.request({
    method: args.method || 'GET',
    path: args.path,
    socketPath: proxy.host.slice(unixPrefix.length),
  });

  const answer = new Promise((resolve, reject) => {
    req.once('error', reject);

    return req.once('response', res => {
      const chunks = [];

      res.on('data', chunk => chunks.push(chunk));

      res.once('error', reject);

      return res.once('end', () => resolve({
        body: concat(chunks).toString(),
        headers: res.headers,
        status: res.statusCode,
      }));
    });
  });

  // Keep the request open when the caller sends only part of it
  if (!!args.is_partial) {
    req.write(args.body);
  } else {
    req.end(args.body);
  }

  return {answer, req};
};

// Start an exec as the Docker CLI does: take over the connection, then stop
// sending, and read the output until Docker is done
const takeOver = (proxy, args) => {
  const socket = net.connect(proxy.host.slice(unixPrefix.length));

  const output = new Promise(resolve => {
    const chunks = [];

    socket.on('data', chunk => chunks.push(chunk));

    socket.on('error', ignore);

    return socket.once('close', () => resolve(concat(chunks).toString()));
  });

  socket.write([
    'POST /exec/id/start HTTP/1.1',
    'Host: docker',
    'Connection: Upgrade',
    'Upgrade: tcp',
    'Content-Type: application/json',
    'Content-Length: 2',
    '',
    '{}',
  ].join('\r\n'));

  // Exit early when the caller keeps sending
  if (!!args && !!args.is_sending) {
    return {output, socket};
  }

  socket.end();

  return {output, socket};
};

// Answer a takeover as Docker does, sending output and noting what it got
const takeOverAnswer = docker => (req, socket, head) => {
  const chunks = [head];

  socket.on('data', chunk => chunks.push(chunk));

  // The caller stopped sending, and Docker gets all of the request body
  socket.once('end', () => docker.body = concat(chunks).toString());

  socket.write(`HTTP/1.1 101 UPGRADED\r\n${upgraded}\r\n\r\nout 1\n`);

  return setTimeout(() => socket.end('out 2\n'), 50);
};

// Use Docker settings for the test, putting the settings back afterwards
const useDocker = (t, settings) => {
  const before = variables.map(variable => [variable, process.env[variable]]);

  t.after(() => {
    variables.forEach(variable => delete process.env[variable]);

    // Put back the settings that were set before the test
    const set = before.filter(([, value]) => value !== undefined);

    return Object.assign(process.env, fromEntries(set));
  });

  variables.forEach(variable => delete process.env[variable]);

  return Object.assign(process.env, settings);
};

// Start a stand-in Docker that answers the way the test says
const startDocker = async (t, args) => {
  const server = args.server || createServer();

  server.on('request', args.answer);

  // Docker answers requests that take over the connection
  if (!!args.upgrade) {
    server.on('upgrade', args.upgrade);
  }

  await new Promise(resolve => server.listen(...args.listen, resolve));

  t.after(() => {
    server.closeAllConnections();

    return server.close();
  });

  return server;
};

// Start a proxy to a stand-in Docker reached over TCP
const startProxy = async (t, answer, upgrade) => {
  const docker = await startDocker(t, {
    answer,
    upgrade,
    listen: [0, localhost],
  });

  useDocker(t, {DOCKER_HOST: `tcp://${localhost}:${docker.address().port}`});

  const proxy = await method({});

  t.after(() => proxy.close({}));

  return proxy;
};

test('Requests and answers go through the proxy', async t => {
  const proxy = await startProxy(t, (req, res) => {
    const chunks = [];

    req.on('data', chunk => chunks.push(chunk));

    return req.on('end', () => {
      res.writeHead(201, {'x-docker': 'answered'});

      return res.end(JSON.stringify({
        body: concat(chunks).toString(),
        method: req.method,
        url: req.url,
      }));
    });
  });

  const {answer} = call(proxy, {
    body: 'body',
    method: 'POST',
    path: '/v1.47/things?is=1',
  });

  const res = await answer;

  return deepEqual({
    answer: JSON.parse(res.body),
    header: res.headers['x-docker'],
    status: res.status,
  },
  {
    answer: {body: 'body', method: 'POST', url: '/v1.47/things?is=1'},
    header: 'answered',
    status: 201,
  });
});

test('The proxy listens where only this user can reach it', async t => {
  const proxy = await startProxy(t, (req, res) => res.end());

  const directory = dirname(proxy.host.slice(unixPrefix.length));

  const mode = statSync(directory).mode & 0o777;

  // The socket in the private directory is the proxy
  const {status} = await call(proxy, {path: '/version'}).answer;

  await proxy.close({});

  return deepEqual({mode, status, is_removed: !existsSync(directory)}, {
    is_removed: true,
    mode: privateMode,
    status: 200,
  });
});

test('Creates are refused once stopped, as other requests go on', async t => {
  const proxy = await startProxy(t, (req, res) => res.end('{}'));

  await proxy.stop({});

  const answers = await Promise.all([
    call(proxy, {method: 'POST', path: '/containers/create'}).answer,
    call(proxy, {method: 'POST', path: '/v1.47/networks/create'}).answer,
    call(proxy, {path: '/containers/json'}).answer,
  ]);

  const [refused] = answers;

  return deepEqual({
    message: JSON.parse(refused.body).message,
    statuses: answers.map(n => n.status),
  },
  {
    message: 'Docker objects are not made while cleaning up',
    statuses: [503, 503, 200],
  });
});

test('Stopping waits for creates, even when their callers left', async t => {
  const answers = [];
  const events = [];

  const proxy = await startProxy(t, (req, res) => {
    // Docker has all of the request, and answers when the test says so
    return req.resume().once('end', () => {
      events.push('creating');

      return answers.push(() => res.end('{"Id":"id"}'));
    });
  });

  // Two creates go on at once, and the caller of the first leaves
  const first = call(proxy, {
    body: '{}',
    method: 'POST',
    path: '/containers/create',
  });

  first.answer.catch(() => events.push('caller left'));

  while (answers.length < 1) {
    await pause(10);
  }

  call(proxy, {body: '{}', method: 'POST', path: '/networks/create'});

  while (answers.length < 2) {
    await pause(10);
  }

  first.req.destroy();

  const stopping = proxy.stop({}).then(() => events.push('stopped'));

  await pause(50);

  const [answerFirst, answerSecond] = answers;

  // Stopping goes on once Docker has answered both creates
  events.push('made 0');

  answerFirst();

  await pause(50);

  events.push('made 1');

  answerSecond();

  await stopping;

  return deepEqual(events, [
    'creating',
    'creating',
    'caller left',
    'made 0',
    'made 1',
    'stopped',
  ]);
});

// Waiting on a create that Docker never got all of would wait forever
const unfinished = {timeout: 5000};

test('A create not sent in full is not waited on', unfinished, async t => {
  const docker = {};

  const proxy = await startProxy(t, req => {
    // Docker gets the start of the create, and never all of it
    docker.received = true;

    req.resume();

    return req.once('close', () => docker.is_closed = true);
  });

  const {answer, req} = call(proxy, {
    body: '{"Image":',
    is_partial: true,
    method: 'POST',
    path: '/containers/create',
  });

  answer.catch(() => {});

  while (!docker.received) {
    await pause(10);
  }

  // The caller exits partway through sending the create
  req.destroy();

  await proxy.stop({});

  return deepEqual(docker, {is_closed: true, received: true});
});

test('A request other than a create ends when its caller leaves', async t => {
  const ended = {};

  const proxy = await startProxy(t, req => {
    // Docker never answers, but sees the request go away
    ended.received = true;

    return req.once('close', () => ended.is_closed = true);
  });

  const {answer, req} = call(proxy, {path: '/images/create'});

  answer.catch(() => {});

  while (!ended.received) {
    await pause(10);
  }

  req.destroy();

  while (!ended.is_closed) {
    await pause(10);
  }

  return deepEqual(ended, {is_closed: true, received: true});
});

test('A Docker that cannot be reached is a failure to answer', async t => {
  // Nothing listens on a port that was free and is closed again
  const closed = net.createServer();

  await new Promise(resolve => closed.listen(0, localhost, resolve));

  const {port} = closed.address();

  await new Promise(resolve => closed.close(resolve));

  useDocker(t, {DOCKER_HOST: `tcp://${localhost}:${port}`});

  const proxy = await method({});

  t.after(() => proxy.close({}));

  const res = await call(proxy, {path: '/containers/json'}).answer;

  return deepEqual({
    is_message: !!JSON.parse(res.body).message,
    status: res.status,
  },
  {is_message: true, status: 502});
});

test('An answer that Docker cuts short is cut short', async t => {
  const proxy = await startProxy(t, (req, res) => {
    res.writeHead(200);

    res.write('part');

    return setTimeout(() => req.socket.destroy(), 20);
  });

  const {answer} = call(proxy, {path: '/containers/json'});

  const error = await answer.catch(err => err.code);

  return deepEqual(error, 'ECONNRESET');
});

test('Docker is reached over TLS', async t => {
  const {cert, key} = makeSelfSignedCert({});
  const certs = mkdtempSync(join(tmpdir(), 'certs-'));

  t.after(() => rmSync(certs, {recursive: true}));

  // Docker trusts the client certificate, and the client trusts Docker
  writeFileSync(join(certs, 'ca.pem'), cert);
  writeFileSync(join(certs, 'cert.pem'), cert);
  writeFileSync(join(certs, 'key.pem'), key);

  const taken = {};

  const docker = await startDocker(t, {
    answer: (req, res) => res.end('{"secure":true}'),
    listen: [0, localhost],
    server: https.createServer({cert, key}),
    upgrade: takeOverAnswer(taken),
  });

  useDocker(t, {
    DOCKER_CERT_PATH: certs,
    DOCKER_HOST: `tcp://localhost:${docker.address().port}`,
    DOCKER_TLS_VERIFY: '1',
  });

  const proxy = await method({});

  t.after(() => proxy.close({}));

  const res = await call(proxy, {path: '/version'}).answer;

  // A Node TLS server stops sending once its caller stops, unlike Docker
  const output = await takeOver(proxy, {is_sending: true}).output;

  return deepEqual({output, answer: JSON.parse(res.body)}, {
    answer: {secure: true},
    output: `HTTP/1.1 101 UPGRADED\r\n${upgraded}\r\n\r\nout 1\nout 2\n`,
  });
});

test('Docker is reached over a socket', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'socket-'));
  const socket = join(directory, 'docker.sock');

  t.after(() => rmSync(directory, {force: true, recursive: true}));

  const taken = {};

  await startDocker(t, {
    answer: (req, res) => res.end(`{"path":"${req.url}"}`),
    listen: [socket],
    upgrade: takeOverAnswer(taken),
  });

  useDocker(t, {DOCKER_HOST: `unix://${socket}`});

  const proxy = await method({});

  t.after(() => proxy.close({}));

  const res = await call(proxy, {path: '/version'}).answer;

  const output = await takeOver(proxy).output;

  return deepEqual({output, answer: JSON.parse(res.body), body: taken.body}, {
    answer: {path: '/version'},
    body: '{}',
    output: `HTTP/1.1 101 UPGRADED\r\n${upgraded}\r\n\r\nout 1\nout 2\n`,
  });
});

test('A socket path that is too long is refused, leaving nothing', async t => {
  // A socket path past the length limit could be cut short when listening
  const parent = mkdtempSync(join(tmpdir(), 'long-'));
  const long = join(parent, 'a'.repeat(120));

  mkdirSync(long);

  t.after(() => {
    delete process.env.TMPDIR;

    return rmSync(parent, {recursive: true});
  });

  useDocker(t, {DOCKER_HOST: `tcp://${localhost}:1`});

  process.env.TMPDIR = long;

  const error = [503, 'ExpectedShorterTempDirectoryForDockerProxy'];

  await rejects(method({}), error);

  return deepEqual(readdirSync(long), []);
});

test('A proxy that cannot listen is an error, leaving nothing', async t => {
  const parent = mkdtempSync(join(tmpdir(), 'parent-'));

  t.after(() => {
    delete process.env.TMPDIR;

    return rmSync(parent, {recursive: true});
  });

  useDocker(t, {DOCKER_HOST: `tcp://${localhost}:1`});

  process.env.TMPDIR = parent;

  // Listening fails, as it would for a socket that cannot be made
  t.mock.method(http.Server.prototype, 'listen', function () {
    process.nextTick(() => this.emit('error', new Error('ListenFailed')));

    return this;
  });

  await rejects(method({}), [503, 'UnexpectedErrorStartingDockerProxy']);

  return deepEqual(readdirSync(parent), []);
});

test('A failure to make the proxy directory is an error', async t => {
  t.after(() => delete process.env.TMPDIR);

  useDocker(t, {DOCKER_HOST: `tcp://${localhost}:1`});

  process.env.TMPDIR = join(tmpdir(), 'missing', 'directory');

  const error = [503, 'UnexpectedErrorMakingDockerProxyDirectory'];

  return await rejects(method({}), error);
});

test('Docker reached over SSH cannot be proxied', async t => {
  useDocker(t, {DOCKER_HOST: 'ssh://user@docker'});

  const error = [400, 'ExpectedDockerHostThatIsNotSshToProxyDocker'];

  return await rejects(method({}), error);
});

test('Docker settings that are not valid are an error', async t => {
  useDocker(t, {DOCKER_HOST: 'tcp://['});

  const error = [400, 'ExpectedValidDockerHostToProxyDocker'];

  return await rejects(method({}), error);
});

test('A takeover gets all output after the caller stops sending', async t => {
  const docker = {};

  const proxy = await startProxy(t, ignore, takeOverAnswer(docker));

  const output = await takeOver(proxy).output;

  return deepEqual({output, body: docker.body}, {
    body: '{}',
    output: `HTTP/1.1 101 UPGRADED\r\n${upgraded}\r\n\r\nout 1\nout 2\n`,
  });
});

test('A takeover Docker cannot be reached for is a failure', async t => {
  // Nothing listens on a port that was free and is closed again
  const closed = net.createServer();

  await new Promise(resolve => closed.listen(0, localhost, resolve));

  const {port} = closed.address();

  await new Promise(resolve => closed.close(resolve));

  useDocker(t, {DOCKER_HOST: `tcp://${localhost}:${port}`});

  const proxy = await method({});

  t.after(() => proxy.close({}));

  const output = await takeOver(proxy).output;

  return deepEqual(output.split('\r\n')[0], 'HTTP/1.1 502 Bad Gateway');
});

test('A takeover Docker cuts short is cut short', async t => {
  const proxy = await startProxy(t, ignore, (req, socket) => {
    socket.write(`HTTP/1.1 101 UPGRADED\r\n${upgraded}\r\n\r\nout 1\n`);

    return setTimeout(() => socket.resetAndDestroy(), 20);
  });

  const output = await takeOver(proxy).output;

  return deepEqual(output.endsWith('out 1\n'), true);
});

test('A takeover ends for Docker once its caller is gone', async t => {
  const docker = {};

  const proxy = await startProxy(t, ignore, (req, socket) => {
    docker.received = true;

    socket.on('error', ignore);

    socket.write(`HTTP/1.1 101 UPGRADED\r\n${upgraded}\r\n\r\n`);

    // Docker sends output, which fails once the caller is gone
    const sending = setInterval(() => socket.write('out\n'), 10);

    return socket.once('close', () => {
      clearInterval(sending);

      return docker.is_closed = true;
    });
  });

  const {socket} = takeOver(proxy);

  while (!docker.received) {
    await pause(10);
  }

  socket.destroy();

  while (!docker.is_closed) {
    await pause(10);
  }

  return deepEqual(docker, {is_closed: true, received: true});
});

test('Closing the proxy ends takeovers going on', async t => {
  const docker = {};

  const proxy = await startProxy(t, ignore, (req, socket) => {
    docker.received = true;

    socket.on('error', ignore);

    return socket.write(`HTTP/1.1 101 UPGRADED\r\n${upgraded}\r\n\r\n`);
  });

  const {output} = takeOver(proxy);

  while (!docker.received) {
    await pause(10);
  }

  await proxy.close({});

  return deepEqual((await output).startsWith('HTTP/1.1 101'), true);
});

test('Headers pass on before a body that takes its time', async t => {
  const docker = {};
  const events = [];

  const proxy = await startProxy(t, (req, res) => {
    // Docker answers a wait right away, and ends once the container exits
    res.writeHead(200, {'Content-Type': 'application/json'});

    res.flushHeaders();

    docker.exit = () => res.end('{"StatusCode":3}');
  });

  const req = http.request({
    method: 'POST',
    path: '/containers/id/wait?condition=next-exit',
    socketPath: proxy.host.slice(unixPrefix.length),
  });

  const ended = new Promise(resolve => {
    return req.once('response', res => {
      events.push('headers');

      res.resume();

      return res.once('end', resolve);
    });
  });

  req.end();

  // The caller sees the headers while the container is still running
  while (!events.length) {
    await pause(10);
  }

  events.push('exited');

  docker.exit();

  await ended;

  return deepEqual(events, ['headers', 'exited']);
});

test('Headers of one connection do not pass through the proxy', async t => {
  const docker = {};

  const proxy = await startProxy(t, (req, res) => {
    docker.headers = req.headers;

    res.setHeader('Connection', 'X-Docker-Hop');
    res.setHeader('X-Docker-Hop', 'hop');
    res.setHeader('X-Docker', 'kept');

    return setTimeout(() => res.end('{}'), 50);
  });

  // The caller sends its request as the last one on its connection
  const req = http.request({
    headers: {
      'Connection': 'close, X-Caller-Hop',
      'Keep-Alive': 'timeout=5',
      'X-Caller': 'kept',
      'X-Caller-Hop': 'hop',
    },
    method: 'POST',
    path: '/containers/id/exec',
    socketPath: proxy.host.slice(unixPrefix.length),
  });

  const headers = new Promise(resolve => {
    return req.once('response', res => res.resume() && resolve(res.headers));
  });

  req.end('{}');

  const answered = await headers;

  return deepEqual({
    answered: [answered['x-docker'], answered['x-docker-hop']],
    connection: docker.headers.connection,
    sent: [
      docker.headers['keep-alive'],
      docker.headers['x-caller'],
      docker.headers['x-caller-hop'],
    ],
  },
  {
    answered: ['kept', undefined],
    connection: 'keep-alive',
    sent: [undefined, 'kept', undefined],
  });
});

test('A request with no Connection header goes through', async t => {
  const proxy = await startProxy(t, (req, res) => res.end('{"ok":true}'));

  // The Docker client, written in Go, sends no Connection header
  const socket = net.connect(proxy.host.slice(unixPrefix.length));

  const answer = new Promise(resolve => {
    return socket.once('data', chunk => resolve(chunk.toString()));
  });

  socket.write('GET /version HTTP/1.1\r\nHost: docker\r\n\r\n');

  const [status] = (await answer).split('\r\n');

  socket.destroy();

  return deepEqual(status, 'HTTP/1.1 200 OK');
});
