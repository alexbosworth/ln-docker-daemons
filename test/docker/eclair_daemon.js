const {createServer} = require('node:http');

const apiPort = '8080/tcp';
const configPath = '/home/eclair/.eclair/eclair.conf';
const passwordSetting = /^eclair\.api\.password = "(.*)"$/m;
const {stringify} = JSON;

/** Make a fake Docker daemon starter that runs a fake Eclair API

  {
    [is_silent]: <Close Requests Without Answers Bool>
    public_key: <Node Identity Public Key Hex String>
    started: [<Started Fake Eclair Object>]
  }

  @returns
  <Start Daemon Function> ({cmd, files}) => <Started Daemon Promise>
*/
module.exports = args => async ({cmd, files}) => {
  const config = files[configPath].toString();

  const [, password] = config.match(passwordSetting);

  const server = createServer((req, res) => {
    const credentials = Buffer.from(`:${password}`).toString('base64');

    res.setHeader('Connection', 'close');

    // Exit early when requests are closed without an answer
    if (!!args.is_silent) {
      return res.socket.destroy();
    }

    // Eclair refuses requests without the API password
    if (req.headers.authorization !== `Basic ${credentials}`) {
      return res.writeHead(401).end(stringify('Invalid authentication'));
    }

    switch (req.url) {
    case '/getinfo':
      return res.writeHead(200).end(stringify({nodeId: args.public_key}));

    case '/getnewaddress':
      return res.writeHead(200).end(stringify('address'));

    default:
      return res.writeHead(404).end(stringify({error: 'Unknown method'}));
    }
  });

  // Listen on IPv4 loopback only, the way Docker publishes container ports
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));

  args.started.push({cmd, config});

  return {
    files: {},
    kill: () => {
      server.closeAllConnections();

      return new Promise(resolve => server.close(resolve));
    },
    ports: {[apiPort]: server.address().port},
  };
};
