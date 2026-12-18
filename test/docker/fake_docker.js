const {createServer} = require('node:http');
const {gunzipSync} = require('node:zlib');
const {setTimeout: delay} = require('node:timers/promises');

const blockSize = 512;
const {ceil} = Math;
const checksumOffset = 148;
const {concat} = Buffer;
const firstPickedPort = 32768;
const isGzip = n => n[0] === 0x1f && n[1] === 0x8b;
const labelOf = url => JSON.parse(url.searchParams.get('filters')).label[0];
const {fromEntries} = Object;
const {keys} = Object;
const parseOctal = n => parseInt(n.replace(/\0.*$/, '').trim(), 8);
const {stringify} = JSON;

// Make a tar archive holding one file
const makeTar = args => {
  const header = Buffer.alloc(blockSize);
  const padded = Buffer.alloc(ceil(args.data.length / blockSize) * blockSize);

  header.write(args.path, 0, 'ascii');
  header.write(args.data.length.toString(8).padStart(11, '0'), 124, 'ascii');
  header.write('0', 156, 'ascii');

  // The checksum is summed with spaces in place of the checksum
  header.fill(' ', checksumOffset, 156);

  const checksum = header.reduce((sum, byte) => sum + byte, 0);

  header.write(`${checksum.toString(8).padStart(6, '0')}\0`, checksumOffset);

  args.data.copy(padded);

  return concat([header, padded, Buffer.alloc(blockSize * 2)]);
};

// Read the files in a tar archive, or nothing when a header is not valid
const filesInTar = (tar, files = {}) => {
  const header = tar.subarray(0, blockSize);

  // Exit early when hitting the end of archive marker
  if (header.length < blockSize || header.every(n => !n)) {
    return files;
  }

  const checksum = parseOctal(header.toString('ascii', checksumOffset, 156));

  // The checksum is summed with spaces in place of the checksum
  const summed = Buffer.from(header).fill(' ', checksumOffset, 156);

  // Exit early when the header checksum is not right
  if (summed.reduce((sum, byte) => sum + byte, 0) !== checksum) {
    return undefined;
  }

  const entryPath = header.toString('utf8', 0, 100).replace(/\0.*$/, '');
  const size = parseOctal(header.toString('ascii', 124, 136));

  const data = tar.subarray(blockSize, blockSize + size);
  const next = blockSize + ceil(size / blockSize) * blockSize;

  return filesInTar(tar.subarray(next), {...files, [`/${entryPath}`]: data});
};

// A container without a daemon serves no files and no ports
const noDaemon = () => ({files: {}, kill: () => {}, ports: {}});

/** Start a fake Docker Engine API and point DOCKER_HOST at it

  {
    [create_delay_ms]: <Wait Before Creating a Container Milliseconds Number>
    [daemons]: {
      <Image Name String>: ({cmd, daemon_at, files}) => <Started Daemon>
    }
    [fail]: {
      [archives]: [<Fail Getting Archives of Path String>]
      [build]: <Fail Building Images 'cut', 'request' or 'step' String>
      [copy]: <Fail Copying Files Into Containers Bool>
      [creates]: [<Fail Creating a Container of Image Name String>]
      [image]: <Fail Checking For Images Bool>
      [inspect]: <Fail Inspecting Containers Bool>
      [lists]: <Fail Listing 'containers' or 'networks' String>
      [networks]: <Fail Creating 'create' or Removing 'remove' String>
      [removes]: <Fail Removing 'conflict', 'error' or 'stuck' String>
      [removing]: <Inspections Until a Container Being Removed Is Gone Number>
      [used]: <Refuse Removing Networks As In Use Count Number>
      [pull]: <Fail Pulling 'request' or 'stream' String>
      [starts]: <Fail Starting Containers Count Number>
      [stops]: <Fail Stopping Containers Count Number>
    }
    [images]: [<Already Pulled Image Name String>]
    [is_offline]: <Docker Is Not Running Bool>
    [network]: <Report No Network 'none' or No Published Ports 'unpublished'>
  }

  @returns via Promise
  {
    builds: [{
      buildargs: <Build Arguments Object>
      files: {
        <Build Context File Path String>: <File Contents Buffer Object>
      }
      t: <Built Image Name String>
    }]
    containers: [{
      Cmd: [<Command Argument String>]
      ExposedPorts: <Exposed Ports Object>
      HostConfig: <Host Configuration Object>
      Image: <Image Name String>
      [files]: {
        <Copied File Path String>: <File Contents Buffer Object>
      }
      id: <Container Id String>
      [is_forced]: <Container Was Force Removed Bool>
      [is_killed]: <Container Was Killed Without a Clean Exit Bool>
      [is_removed]: <Container Was Removed Bool>
      [is_removing_volumes]: <Anonymous Volumes Were Removed Bool>
      [is_started]: <Container Was Started Bool>
      [is_stopped]: <Container Was Stopped Bool>
      [ports]: {
        <Container Port String>: <Published Host Port Number>
      }
    }]
    fail: <Failures, Which Can Be Changed While Running, Object>
    images: [<Pulled Image Name String>]
    kill: () => <Stop Docker and Daemons Promise>
    networks: [{
      Id: <Network Id String>
      [is_removed]: <Network Was Removed Bool>
      Labels: <Labels Object>
      Name: <Network Name String>
    }]
    requests: [<Received Request Method and Path String>]
  }
*/
module.exports = async args => {
  const builds = [];
  const containers = [];
  const daemons = {...args.daemons};
  const networks = [];
  const fail = {...args.fail};
  const requests = [];

  const creates = [...(fail.creates || [])];
  let picked = 0;
  const pulled = [...(args.images || [])];
  let starts = fail.starts || 0;
  let stops = fail.stops || 0;
  let used = fail.used || 0;

  const find = id => containers.find(n => n.id === id);

  // Find the daemon of the running container at a host
  const daemonAt = host => {
    const container = containers.find(n => n.ip === host && !!n.daemon);

    return !container ? undefined : container.daemon;
  };

  // Start a container's daemon and decide which host ports it publishes
  const start = async container => {
    const bindings = container.HostConfig.PortBindings;
    const startDaemon = daemons[container.Image] || noDaemon;

    const daemon = await startDaemon({
      cmd: container.Cmd,
      files: container.files || {},
      daemon_at: daemonAt,
    });

    const published = keys(bindings).map(port => {
      const requested = Number(bindings[port][0].HostPort);

      // A daemon listens on its own ports, others are published as requested
      if (!!daemon.ports[port] || !!requested) {
        return [port, daemon.ports[port] || requested];
      }

      // Docker picks a host port when none is requested
      const pickedPort = firstPickedPort + picked;

      picked += 1;

      return [port, pickedPort];
    });

    container.daemon = daemon;
    container.is_started = true;
    container.ports = fromEntries(published);

    return;
  };

  // Describe a container the way Docker inspects it
  const describe = container => {
    const ports = keys(container.ports).reduce((sum, port) => {
      const [{HostIp}] = container.HostConfig.PortBindings[port];

      sum[port] = [{HostIp, HostPort: `${container.ports[port]}`}];

      return sum;
    },
    {});

    return {
      Id: container.id,
      NetworkSettings: {
        Networks: args.network === 'none' ? undefined : {
          [container.HostConfig.NetworkMode || 'bridge']: {
            IPAddress: container.ip,
          },
        },
        Ports: args.network === 'unpublished' ? null : ports,
      },
    };
  };

  // Answer requests, in the order they are checked
  const routes = [
    [/^GET \/images\/(.+)\/json$/, ({match, reply}) => {
      if (!!fail.image) {
        return reply(500, {message: 'Docker failed to check for the image'});
      }

      if (!pulled.includes(match[1])) {
        return reply(404, {message: `No such image: ${match[1]}`});
      }

      return reply(200, {Id: `sha256:${'0'.repeat(64)}`});
    }],

    [/^POST \/images\/create$/, ({res, reply, url}) => {
      const from = url.searchParams.get('fromImage');
      const tag = url.searchParams.get('tag');

      if (fail.pull === 'request') {
        return reply(500, {message: 'Docker failed to start pulling'});
      }

      const progress = `${stringify({status: `Pulling from ${from}`})}\n`;

      res.writeHead(200, {'Content-Type': 'application/json'});

      // Drop the connection partway through the pull
      if (fail.pull === 'stream') {
        return res.write(progress, () => res.socket.destroy());
      }

      pulled.push(`${from}:${tag}`);

      res.write(progress);

      return res.end(`${stringify({status: 'Downloaded newer image'})}\n`);
    }],

    [/^POST \/build$/, ({raw, res, reply, url}) => {
      const buildargs = JSON.parse(url.searchParams.get('buildargs'));
      const t = url.searchParams.get('t');

      if (fail.build === 'request') {
        return reply(500, {message: 'Docker failed to start the build'});
      }

      builds.push({buildargs, t, files: filesInTar(raw)});

      res.writeHead(200, {'Content-Type': 'application/json'});

      const step = `${stringify({stream: 'Step 1/2 : FROM builder'})}\n`;

      // Drop the connection partway through the build
      if (fail.build === 'cut') {
        return res.write(step, () => res.socket.destroy());
      }

      res.write(step);

      // A step that fails is reported in the build output
      if (fail.build === 'step') {
        const error = 'The command returned a non-zero code: 2';

        return res.end(`${stringify({error, errorDetail: {code: 2}})}\n`);
      }

      pulled.push(t);

      return res.end(`${stringify({stream: `Successfully tagged ${t}`})}\n`);
    }],

    [/^GET \/containers\/json$/, ({reply, url}) => {
      const [key, value] = labelOf(url).split('=');

      if (fail.lists === 'containers') {
        return reply(500, {message: 'Docker failed to list the containers'});
      }

      const listed = containers.filter(n => !n.is_removed).filter(n => {
        return n.Labels[key] === value;
      });

      return reply(200, listed.map(n => ({Id: n.id})));
    }],

    [/^POST \/containers\/create$/, async ({body, reply}) => {
      // A slow Docker takes a while to answer a request to create
      await delay(args.create_delay_ms || 0);

      const created = JSON.parse(body);
      const failing = creates.indexOf(created.Image);

      if (failing !== -1) {
        creates.splice(failing, 1);

        return reply(500, {message: 'Docker failed to create the container'});
      }

      const id = (containers.length + 1).toString(16).padStart(64, '0');
      const ip = `172.17.0.${containers.length + 2}`;

      containers.push({...created, id, ip});

      return reply(201, {Id: id, Warnings: []});
    }],

    [/^POST \/containers\/(\w+)\/start$/, async ({match, reply}) => {
      if (!!starts) {
        starts -= 1;

        return reply(500, {message: 'Docker failed to start the container'});
      }

      await start(find(match[1]));

      return reply(204);
    }],

    [/^GET \/containers\/(\w+)\/json$/, ({match, reply}) => {
      if (!!fail.inspect) {
        return reply(500, {message: 'Docker failed to inspect the container'});
      }

      const container = find(match[1]);

      // A container being removed is gone after it has been inspected a bit
      if (!!container && !!container.removing && !--container.removing) {
        container.is_removed = true;
      }

      if (!container || !!container.is_removed) {
        return reply(404, {message: `No such container: ${match[1]}`});
      }

      return reply(200, describe(container));
    }],

    [/^POST \/containers\/(\w+)\/stop$/, ({match, reply}) => {
      if (!!stops) {
        stops -= 1;

        return reply(500, {message: 'Docker failed to stop the container'});
      }

      find(match[1]).is_stopped = true;

      return reply(204);
    }],

    [/^POST \/containers\/(\w+)\/kill$/, ({match, reply}) => {
      find(match[1]).is_killed = true;

      return reply(204);
    }],

    [/^DELETE \/containers\/(\w+)$/, ({match, reply, url}) => {
      const container = find(match[1]);

      // Docker that is already removing a container refuses to remove it
      if (fail.removes === 'conflict' || fail.removes === 'stuck') {
        const inspections = fail.removes === 'stuck' ? Infinity : 1;
        const removing = fail.removing || inspections;

        container.removing = container.removing || removing;

        return reply(409, {message: 'removal is already in progress'});
      }

      if (fail.removes === 'error') {
        return reply(500, {message: 'Docker failed to remove the container'});
      }

      container.is_forced = url.searchParams.get('force') === 'true';
      container.is_removing_volumes = url.searchParams.get('v') === 'true';
      container.is_removed = true;

      return reply(204);
    }],

    [/^PUT \/containers\/(\w+)\/archive$/, ({match, raw, reply, url}) => {
      const container = find(match[1]);
      const path = url.searchParams.get('path');

      if (!!fail.copy) {
        return reply(500, {message: 'Docker failed to copy the files'});
      }

      const files = filesInTar(isGzip(raw) ? gunzipSync(raw) : raw);

      if (!files) {
        return reply(400, {message: 'archive/tar: invalid tar header'});
      }

      // Files land relative to the path the archive is copied into
      const copied = keys(files).map(file => {
        return [`${path.replace(/\/$/, '')}${file}`, files[file]];
      });

      container.files = {...container.files, ...fromEntries(copied)};

      return reply(200, {});
    }],

    [/^GET \/containers\/(\w+)\/archive$/, ({match, res, reply, url}) => {
      const path = url.searchParams.get('path');

      if ((fail.archives || []).includes(path)) {
        return reply(500, {message: 'Docker failed to get the archive'});
      }

      const data = find(match[1]).daemon.files[path];

      if (!data) {
        return reply(404, {message: `Could not find the file ${path}`});
      }

      res.writeHead(200, {'Content-Type': 'application/x-tar'});

      return res.end(makeTar({data, path: path.split('/').pop()}));
    }],

    [/^POST \/networks\/create$/, ({body, reply}) => {
      if (fail.networks === 'create') {
        return reply(500, {message: 'Docker failed to create the network'});
      }

      const Id = (networks.length + 1).toString(16).padStart(64, 'a');

      const created = JSON.parse(body);

      networks.push({Id, Labels: created.Labels, Name: created.Name});

      return reply(201, {Id, Warning: ''});
    }],

    [/^GET \/networks$/, ({reply, url}) => {
      const [key, value] = labelOf(url).split('=');

      if (fail.lists === 'networks') {
        return reply(500, {message: 'Docker failed to list the networks'});
      }

      const listed = networks.filter(n => !n.is_removed).filter(n => {
        return n.Labels[key] === value;
      });

      return reply(200, listed.map(n => ({Id: n.Id})));
    }],

    [/^DELETE \/networks\/(\w+)$/, ({match, reply}) => {
      const network = networks.find(n => n.Id === match[1]);

      if (fail.networks === 'remove') {
        return reply(500, {message: 'Docker failed to remove the network'});
      }

      if (!network || !!network.is_removed) {
        return reply(404, {message: `network ${match[1]} not found`});
      }

      // A network with containers still attached cannot be removed
      if (!!used) {
        used -= 1;

        const inUse = `network ${network.Name} has active endpoints`;

        return reply(403, {message: `error while removing network: ${inUse}`});
      }

      network.is_removed = true;

      return reply(204);
    }],

    [/^/, ({reply}) => reply(404, {message: 'page not found'})],
  ];

  const server = createServer((req, res) => {
    const chunks = [];

    req.on('data', chunk => chunks.push(chunk));

    return req.on('end', () => {
      const url = new URL(req.url, 'http://docker');

      const request = `${req.method} ${url.pathname}`;

      requests.push(request);

      const [pattern, respond] = routes.find(([n]) => n.test(request));

      return respond({
        res,
        url,
        body: concat(chunks).toString(),
        raw: concat(chunks),
        match: request.match(pattern),
        reply: (code, json) => {
          res.writeHead(code, {'Content-Type': 'application/json'});

          return res.end(stringify(json));
        },
      });
    });
  });

  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));

  // Dockerode connects to the Docker Engine named by DOCKER_HOST
  delete process.env.DOCKER_CERT_PATH;
  delete process.env.DOCKER_TLS_VERIFY;

  process.env.DOCKER_HOST = `tcp://127.0.0.1:${server.address().port}`;

  // A Docker Engine that is not running refuses connections
  if (!!args.is_offline) {
    server.close();
  }

  return {
    builds,
    containers,
    fail,
    networks,
    requests,
    images: pulled,
    kill: async () => {
      server.closeAllConnections();
      server.close();

      const started = containers.filter(n => !!n.daemon);

      return await Promise.all(started.map(n => n.daemon.kill()));
    },
  };
};

module.exports.firstPickedPort = firstPickedPort;
