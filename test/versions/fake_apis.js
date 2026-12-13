const {dockerHubApi} = require('./../../versions/constants');
const {gitHubApi} = require('./../../versions/constants');
const pinnedImages = require('./../../versions/pinned_images');
const {tagPageSize} = require('./../../versions/constants');

const both = [
  {architecture: 'amd64', os: 'linux'},
  {architecture: 'arm64', os: 'linux'},
];

const tagsUrl = repo => {
  const [namespace, name] = repo.split('/');

  return `${dockerHubApi}/${namespace}/repositories/${name}/tags`;
};

/** Fake Docker Hub and GitHub answers for the default images

  Each repo has its pinned tag, and each daemon its release, unless changed

  {
    [releases]: {<GitHub Repo String>: <Release JSON Object>}
    [tags]: {<Docker Hub Repo String>: [<Tag Result Object>]}
  }

  @returns
  {
    fetch: <Fetch Function>
    requests: [{
      [headers]: <Request Headers Object>
      url: <URL String>
    }]
  }
*/
module.exports = args => {
  const requests = [];
  const routes = {};

  pinnedImages({}).images.forEach(({image, upstream}) => {
    const [repo, tag] = image.split(':');

    const results = (args.tags || {})[repo] || [{images: both, name: tag}];

    routes[`${tagsUrl(repo)}?page_size=${tagPageSize}`] = {
      results,
      next: null,
    };

    // Exit early when the daemon has no releases
    if (!upstream) {
      return;
    }

    const url = `https://github.com/${upstream}/releases/tag/v${tag}`;

    routes[`${gitHubApi}/${upstream}/releases/latest`] =
      (args.releases || {})[upstream] || {html_url: url, tag_name: tag};
  });

  const fetch = async (url, options) => {
    requests.push({url, headers: options.headers});

    return {ok: true, json: async () => routes[url], status: 200};
  };

  return {fetch, requests};
};

module.exports.both = both;
module.exports.tagsUrl = tagsUrl;
