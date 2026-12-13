const {posix} = require('node:path');
const {win32} = require('node:path');

const {byteLength} = Buffer;
const maxSocketPathBytes = 103; // Longer paths can be cut short, not refused
const socketFile = 'd.sock'; // Kept short, socket paths have a length limit

/** Where the Docker proxy listens, in a directory private to this user

  {
    directory: <Private Directory Path String>
    platform: <Platform Name String>
  }

  @returns
  {
    host: <Docker Host String>
    is_too_long: <Socket Path Is Too Long to Listen On Safely Bool>
    path: <Listen Path String>
  }
*/
module.exports = args => {
  // Exit early on Windows, where the proxy is a named pipe
  if (args.platform === 'win32') {
    const name = win32.basename(args.directory);

    return {
      host: `npipe:////./pipe/${name}`,
      is_too_long: false,
      path: `\\\\.\\pipe\\${name}`,
    };
  }

  const path = posix.join(args.directory, socketFile);

  return {
    path,
    host: `unix://${path}`,
    is_too_long: byteLength(path) > maxSocketPathBytes,
  };
};
