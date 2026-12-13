const digitRuns = /\d+/;
const escape = n => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Pattern of tags shaped like a tag, with any numbers in the number places

  v0.21.8-beta matches v0.22.0-beta, but not v0.22.0-beta.rc1 or latest

  {
    tag: <Tag String>
  }

  @returns
  {
    pattern: <Tags of the Same Shape RegExp>
  }
*/
module.exports = args => {
  const parts = args.tag.split(digitRuns).map(escape);

  return {pattern: new RegExp(`^${parts.join('\\d+')}$`)};
};
