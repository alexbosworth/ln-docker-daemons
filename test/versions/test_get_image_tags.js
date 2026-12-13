const {deepEqual} = require('node:assert').strict;
const {rejects} = require('node:assert').strict;
const test = require('node:test');

const fakeApis = require('./fake_apis');
const getImageTags = require('./../../versions/get_image_tags');
const {maxTagPages} = require('./../../versions/constants');
const {tagPageSize} = require('./../../versions/constants');

const first = 'https://hub.docker.com/v2/namespaces/lightninglabs' +
  `/repositories/lnd/tags?page_size=${tagPageSize}`;

// Answer each URL from a list of pages, noting the URLs asked for
const pagesFetch = pages => {
  const urls = [];

  const fetch = async url => {
    urls.push(url);

    return {json: async () => pages[url], ok: true};
  };

  return {fetch, urls};
};

const tests = [
  {
    args: {repo: 'lightninglabs/lnd'},
    description: 'A fetch function is expected',
    error: [400, 'ExpectedFetchFunctionToGetImageTags'],
  },
  {
    args: {fetch: fakeApis({}).fetch},
    description: 'A repo is expected',
    error: [400, 'ExpectedNamespaceAndRepoToGetImageTags'],
  },
  {
    args: {fetch: fakeApis({}).fetch, repo: 'lnd'},
    description: 'A repo with its namespace is expected',
    error: [400, 'ExpectedNamespaceAndRepoToGetImageTags'],
  },
  {
    args: {
      fetch: async () => ({json: async () => ({}), ok: true}),
      repo: 'lightninglabs/lnd',
    },
    description: 'A page without results is an error',
    error: [503, 'ExpectedResultsInImageTagsResponse', {url: first}],
  },
  {
    args: {
      fetch: async () => ({ok: false, status: 503}),
      repo: 'lightninglabs/lnd',
    },
    description: 'A failure to get a page is an error',
    error: [503, 'UnexpectedStatusGettingJson', {status: 503, url: first}],
  },
];

tests.forEach(({args, description, error}) => {
  return test(description, async () => rejects(getImageTags(args), error));
});

test('Tags are read from each page, with their Linux platforms', async () => {
  const {fetch, urls} = pagesFetch({
    [first]: {
      next: 'https://hub.docker.com/next',
      results: [{
        images: [
          {architecture: 'amd64', os: 'linux'},
          {architecture: 'unknown', os: 'unknown'},
          {architecture: 'arm64', os: 'linux'},
        ],
        name: 'v0.21.8-beta',
      }],
    },
    'https://hub.docker.com/next': {
      next: null,
      results: [{name: 'old'}],
    },
  });

  const {tags} = await getImageTags({fetch, repo: 'lightninglabs/lnd'});

  deepEqual(urls, [first, 'https://hub.docker.com/next']);

  return deepEqual(tags, [
    {platforms: ['amd64', 'arm64'], tag: 'v0.21.8-beta'},
    {platforms: [], tag: 'old'},
  ]);
});

test('Only the first pages of tags are read', async () => {
  const urls = [];

  const fetch = async url => {
    urls.push(url);

    const results = Array.from({length: tagPageSize}, () => ({name: 'tag'}));

    return {json: async () => ({results, next: `${url}+`}), ok: true};
  };

  const {tags} = await getImageTags({fetch, repo: 'lightninglabs/lnd'});

  deepEqual(urls.length, maxTagPages);

  return deepEqual(tags.length, maxTagPages * tagPageSize);
});
