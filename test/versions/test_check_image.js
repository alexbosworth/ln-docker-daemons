const {deepEqual} = require('node:assert').strict;
const {rejects} = require('node:assert').strict;
const test = require('node:test');

const {both} = require('./fake_apis');
const checkImage = require('./../../versions/check_image');
const fakeApis = require('./fake_apis');

const amd64 = [{architecture: 'amd64', os: 'linux'}];
const image = 'lightninglabs/lnd:v0.21.8-beta';
const notes = 'https://github.com/lightningnetwork/lnd/releases/tag/';

// Answer with the given tags and latest release
const fetchOf = ({release, tags}) => async url => {
  const isRelease = url.startsWith('https://api.github.com/');

  const json = isRelease ?
    {html_url: notes + release, tag_name: release} :
    {next: null, results: tags};

  return {json: async () => json, ok: true};
};

const tests = [
  {
    args: {image},
    description: 'A fetch function is expected',
    error: [400, 'ExpectedFetchFunctionToCheckImage'],
  },
  {
    args: {fetch: fakeApis({}).fetch},
    description: 'An image is expected',
    error: [400, 'ExpectedTaggedImageNameToCheckImage'],
  },
  {
    args: {fetch: fakeApis({}).fetch, image: 'lightninglabs/lnd'},
    description: 'An image with a tag is expected',
    error: [400, 'ExpectedTaggedImageNameToCheckImage'],
  },
  {
    args: {image, fetch: async () => ({ok: false, status: 500})},
    description: 'A failure to get the tags is an error',
    error: [503, 'UnexpectedStatusGettingJson'],
  },
];

tests.forEach(({args, description, error}) => {
  return test(description, async () => rejects(checkImage(args), error));
});

const checks = [
  {
    description: 'An image on the newest tag is up to date',
    expected: {
      is_behind: false,
      is_upstream_ahead: false,
      newest: 'v0.21.8-beta',
      newest_missing_platforms: null,
    },
    release: 'v0.21.8-beta',
    tags: [
      {images: both, name: 'v0.21.8-beta'},
      {images: both, name: 'v0.21.7-beta'},
      {images: both, name: 'v0.22.0-beta.rc1'},
      {images: both, name: 'daily-testing-only'},
    ],
  },
  {
    description: 'An image with a newer tag is behind',
    expected: {
      is_behind: true,
      is_upstream_ahead: false,
      newest: 'v0.22.0-beta',
      newest_missing_platforms: null,
    },
    release: 'v0.22.0-beta',
    tags: [
      {images: both, name: 'v0.21.9-beta'},
      {images: both, name: 'v0.22.0-beta'},
      {images: both, name: 'v0.21.8-beta'},
    ],
  },
  {
    description: 'A newer tag missing a platform is noted, not taken',
    expected: {
      is_behind: false,
      is_upstream_ahead: false,
      newest: 'v0.21.8-beta',
      newest_missing_platforms: 'v0.22.0-beta',
    },
    release: 'v0.22.0-beta',
    tags: [
      {images: amd64, name: 'v0.22.0-beta'},
      {images: both, name: 'v0.21.8-beta'},
    ],
  },
  {
    description: 'A release without an image yet is noted',
    expected: {
      is_behind: false,
      is_upstream_ahead: true,
      newest: 'v0.21.8-beta',
      newest_missing_platforms: null,
    },
    release: 'v0.22.0-beta',
    tags: [{images: both, name: 'v0.21.8-beta'}],
  },
  {
    description: 'A pinned tag that is gone from the repo stays the newest',
    expected: {
      is_behind: false,
      is_upstream_ahead: false,
      newest: 'v0.21.8-beta',
      newest_missing_platforms: null,
    },
    release: 'v0.21.8-beta',
    tags: [],
  },
];

checks.forEach(({description, expected, release, tags}) => {
  return test(description, async () => {
    const got = await checkImage({
      image,
      daemon: 'LND',
      fetch: fetchOf({release, tags}),
      upstream: 'lightningnetwork/lnd',
    });

    return deepEqual(got, {
      image,
      daemon: 'LND',
      is_behind: expected.is_behind,
      is_upstream_ahead: expected.is_upstream_ahead,
      newest: expected.newest,
      newest_missing_platforms: expected.newest_missing_platforms,
      pinned: 'v0.21.8-beta',
      upstream: {tag: release, url: notes + release},
    });
  });
});

test('A daemon without releases is checked by its tags alone', async () => {
  const urls = [];

  const got = await checkImage({
    fetch: async url => {
      urls.push(url);

      return {
        json: async () => ({
          next: null,
          results: [{images: both, name: 'v2'}],
        }),
        ok: true,
      };
    },
    image: 'lightninglabs/loopserver:v1',
  });

  deepEqual(urls.length, 1);

  return deepEqual(got, {
    daemon: undefined,
    image: 'lightninglabs/loopserver:v1',
    is_behind: true,
    is_upstream_ahead: false,
    newest: 'v2',
    newest_missing_platforms: null,
    pinned: 'v1',
    upstream: undefined,
  });
});
