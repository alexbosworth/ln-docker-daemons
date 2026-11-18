const {deepEqual} = require('node:assert').strict;
const test = require('node:test');
const {throws} = require('node:assert').strict;

const firstFileInTar = require('./../../docker/first_file_in_tar');
const method = require('./../../docker/make_tar');

const blockSize = 512;
const {ceil} = Math;
const field = (header, start, end) => header.toString('ascii', start, end);
const file = Buffer.from('file contents');
const longPath = `/${'a'.repeat(101)}`;
const longUnicodePath = `/${'é'.repeat(51)}`;
const trimmed = n => n.replace(/\0.*$/, '');

// Describe the entries of a tar archive, checking each header checksum
const describeTar = tar => {
  const entries = [];
  let offset = 0;

  while (tar.subarray(offset, offset + blockSize).some(n => !!n)) {
    const header = tar.subarray(offset, offset + blockSize);
    const size = parseInt(field(header, 124, 136), 8);

    const checksum = parseInt(field(header, 148, 156), 8);
    const summed = Buffer.from(header).fill(' ', 148, 156);

    entries.push({
      data: tar.subarray(offset + blockSize, offset + blockSize + size),
      is_checked: summed.reduce((sum, n) => sum + n, 0) === checksum,
      magic: field(header, 257, 265),
      mode: trimmed(field(header, 100, 108)),
      path: trimmed(header.toString('utf8', 0, 100)),
      type: field(header, 156, 157),
    });

    offset += blockSize + ceil(size / blockSize) * blockSize;
  }

  const end = tar.subarray(offset);

  return {entries, end_blocks: end.length / blockSize};
};

// The description of a regular file entry in an archive
const entry = args => ({
  data: args.data,
  path: args.path,
  is_checked: true,
  magic: 'ustar\x0000',
  mode: '0000644',
  type: '0',
});

const tests = [
  {
    args: {files: [{data: file, path: '/root/.lnd/tls.cert'}]},
    description: 'A file is archived with a path relative to the root',
    expected: {
      end_blocks: 2,
      entries: [entry({data: file, path: 'root/.lnd/tls.cert'})],
      first: file,
    },
  },
  {
    args: {
      files: [
        {data: Buffer.alloc(700, 1), path: 'a/b'},
        {data: Buffer.alloc(0), path: '/c'},
        {data: file, path: '/d'},
      ],
    },
    description: 'Files are archived in order, padded to whole blocks',
    expected: {
      end_blocks: 2,
      entries: [
        entry({data: Buffer.alloc(700, 1), path: 'a/b'}),
        entry({data: Buffer.alloc(0), path: 'c'}),
        entry({data: file, path: 'd'}),
      ],
      first: Buffer.alloc(700, 1),
    },
  },
  {
    args: {files: [{data: file, path: '/data/café.txt'}]},
    description: 'A path with characters beyond ASCII is kept as UTF-8',
    expected: {
      end_blocks: 2,
      entries: [entry({data: file, path: 'data/café.txt'})],
      first: file,
    },
  },
  {
    args: {files: []},
    description: 'An archive without files is only the end marker',
    expected: {end_blocks: 2, entries: [], first: undefined},
  },
  {
    args: {files: [{data: file, path: longPath}]},
    description: 'A path that does not fit in a header is an error',
    error: 'ExpectedFilePathOfAtMost100BytesForTarArchive',
  },
  {
    args: {files: [{data: file, path: longUnicodePath}]},
    description: 'A path that does not fit in a header in bytes is an error',
    error: 'ExpectedFilePathOfAtMost100BytesForTarArchive',
  },
  {
    args: {files: [{data: file, path: '/'}]},
    description: 'A file is expected to have a name',
    error: 'ExpectedFilePathOfAtMost100BytesForTarArchive',
  },
];

tests.forEach(({args, description, error, expected}) => {
  return test(description, () => {
    if (!!error) {
      return throws(() => method(args), new Error(error));
    }

    const {tar} = method(args);

    const res = {...describeTar(tar), first: firstFileInTar({tar}).file};

    return deepEqual(res, expected);
  });
});
