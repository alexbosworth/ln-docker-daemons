const {equal} = require('node:assert').strict;
const test = require('node:test');

const compareTags = require('./../../versions/compare_tags');

const {sign} = Math;

const tests = [
  {
    a: 'v0.21.9-beta',
    b: 'v0.21.8-beta',
    description: 'A later patch release is newer',
    expected: 1,
  },
  {
    a: '32.1',
    b: '33.0',
    description: 'An earlier major release is older',
    expected: -1,
  },
  {
    a: 'v32.1',
    b: '32.1',
    description: 'A tag with a v prefix is the same version',
    expected: 0,
  },
  {
    a: '32',
    b: '32.0',
    description: 'A missing number counts as 0',
    expected: 0,
  },
  {
    a: '32.0.1',
    b: '32',
    description: 'An extra number past the end is newer',
    expected: 1,
  },
  {
    a: '32',
    b: '32.0.1',
    description: 'A missing number before the end is older',
    expected: -1,
  },
  {
    a: 'latest',
    b: 'latest',
    description: 'Tags without numbers are the same',
    expected: 0,
  },
];

tests.forEach(({a, b, description, expected}) => {
  return test(description, () => {
    return equal(sign(compareTags({a, b}).order) + 0, expected);
  });
});
