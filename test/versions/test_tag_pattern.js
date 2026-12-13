const {deepEqual} = require('node:assert').strict;
const test = require('node:test');

const tagPattern = require('./../../versions/tag_pattern');

const tests = [
  {
    description: 'LND release tags match, release candidates do not',
    expected: [true, true, false, false],
    tag: 'v0.21.8-beta',
    tags: ['v0.21.8-beta', 'v0.22.10-beta', 'v0.22.0-beta.rc1', 'latest'],
  },
  {
    description: 'Bitcoin Core release tags match, others do not',
    expected: [true, false, false, false, false],
    tag: '32.1',
    tags: ['33.0', '33', '33.0rc1', '33.0-alpine', 'v33.0'],
  },
  {
    description: 'Dots are not taken as any character',
    expected: [false],
    tag: '0.13.1',
    tags: ['0x13x1'],
  },
];

tests.forEach(({description, expected, tag, tags}) => {
  return test(description, () => {
    const {pattern} = tagPattern({tag});

    return deepEqual(tags.map(n => pattern.test(n)), expected);
  });
});
