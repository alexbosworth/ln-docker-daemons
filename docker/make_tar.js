const blockSize = 512;
const {byteLength} = Buffer;
const {ceil} = Math;
const checksumOffset = 148;
const {concat} = Buffer;
const fileMode = '0000644\0';
const maxPathLength = 100;
const modeOffset = 100;
const mtimeOffset = 136;
const octal = (n, digits) => `${n.toString(8).padStart(digits, '0')}\0`;
const regularFileType = '0';
const relativePath = path => path.replace(/^\/+/, '');
const sizeOffset = 124;
const typeOffset = 156;
const ustarMagic = 'ustar\x0000';
const ustarOffset = 257;

/** Make a tar archive of files, to copy them into a container

  {
    files: [{
      data: <File Contents Buffer Object>
      path: <File Path String>
    }]
  }

  @throws
  <Error>

  @returns
  {
    tar: <Tar Archive Buffer Object>
  }
*/
module.exports = args => {
  const entries = args.files.map(({data, path}) => {
    // Paths are relative to the directory the archive is copied into
    const entryPath = relativePath(path);

    // Paths are written as UTF-8, so their size is counted in bytes
    if (!entryPath || byteLength(entryPath) > maxPathLength) {
      throw new Error('ExpectedFilePathOfAtMost100BytesForTarArchive');
    }

    const header = Buffer.alloc(blockSize);
    const padded = Buffer.alloc(ceil(data.length / blockSize) * blockSize);

    header.write(entryPath, 0, 'utf8');
    header.write(fileMode, modeOffset, 'ascii');
    header.write(octal(data.length, 11), sizeOffset, 'ascii');
    header.write(octal(0, 11), mtimeOffset, 'ascii');
    header.write(regularFileType, typeOffset, 'ascii');
    header.write(ustarMagic, ustarOffset, 'ascii');

    // The checksum is summed with spaces in place of the checksum
    header.fill(' ', checksumOffset, checksumOffset + 8);

    const checksum = header.reduce((sum, byte) => sum + byte, 0);

    header.write(octal(checksum, 6), checksumOffset, 'ascii');

    data.copy(padded);

    return concat([header, padded]);
  });

  // An archive ends with two blocks of zeros
  return {tar: concat(entries.concat(Buffer.alloc(blockSize * 2)))};
};
