const {createHash} = require('node:crypto');
const {join} = require('node:path');
const {readFileSync} = require('node:fs');

const dockerfile = join(__dirname, '..', '..', 'lnd', 'lowscrypt.Dockerfile');
const repo = 'ln-docker-daemons/lnd-lowscrypt';

const hash = createHash('sha256').update(readFileSync(dockerfile));

const version = hash.digest('hex').slice(0, 8);

/** Name of the lowscrypt LND image built from a release tag

  {
    tag: <LND Release Tag String>
  }

  @returns
  <Lowscrypt LND Image Name String>
*/
module.exports = args => `${repo}:${args.tag}-${version}`;
