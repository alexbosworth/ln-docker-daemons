const {deepEqual} = require('node:assert').strict;
const {rejects} = require('node:assert').strict;
const test = require('node:test');

const getLatestRelease = require('./../../versions/get_latest_release');

const answer = json => async () => ({json: async () => json, ok: true});
const latest = 'https://api.github.com/repos/ACINQ/eclair/releases/latest';
const notes = 'https://github.com/ACINQ/eclair/releases/tag/v0.14.9';

const tests = [
  {
    args: {repo: 'ACINQ/eclair'},
    description: 'A fetch function is expected',
    error: [400, 'ExpectedFetchFunctionToGetLatestRelease'],
  },
  {
    args: {fetch: answer({})},
    description: 'A repo is expected',
    error: [400, 'ExpectedOwnerAndRepoToGetLatestRelease'],
  },
  {
    args: {fetch: answer({tag_name: 'v0.14.9'}), repo: 'ACINQ/eclair'},
    description: 'A release without notes is an error',
    error: [503, 'ExpectedTagAndUrlOfLatestRelease', {repo: 'ACINQ/eclair'}],
  },
  {
    args: {fetch: answer({html_url: notes}), repo: 'ACINQ/eclair'},
    description: 'A release without a tag is an error',
    error: [503, 'ExpectedTagAndUrlOfLatestRelease', {repo: 'ACINQ/eclair'}],
  },
  {
    args: {
      fetch: async () => ({ok: false, status: 403}),
      repo: 'ACINQ/eclair',
    },
    description: 'A failure to get the release is an error',
    error: [503, 'UnexpectedStatusGettingJson', {status: 403, url: latest}],
  },
];

tests.forEach(({args, description, error}) => {
  return test(description, async () => rejects(getLatestRelease(args), error));
});

test('The latest release is got from GitHub', async () => {
  const requests = [];

  const release = await getLatestRelease({
    fetch: async (url, options) => {
      requests.push({url, headers: options.headers});

      return {
        json: async () => ({html_url: notes, tag_name: 'v0.14.9'}),
        ok: true,
      };
    },
    repo: 'ACINQ/eclair',
  });

  deepEqual(requests, [{
    headers: {accept: 'application/vnd.github+json'},
    url: latest,
  }]);

  return deepEqual(release, {tag: 'v0.14.9', url: notes});
});
