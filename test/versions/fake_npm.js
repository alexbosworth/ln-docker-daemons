const exitError = () => Object.assign(new Error('Exited'), {code: 1});

/** Fake npm, which answers outdated and audit like npm does

  npm exits with 1 when it finds something, but still prints JSON

  {
    [outdated]: <Outdated JSON Object>
    [vulnerabilities]: <Vulnerabilities Count Number>
  }

  @returns
  {
    npm: (<Arguments Array>, (<Exit Error Object>, <Stdout String>) => {})
  }
*/
module.exports = args => {
  const outdated = args.outdated || {};
  const total = args.vulnerabilities || 0;

  const answers = {
    audit: {
      err: !!total ? exitError() : null,
      stdout: JSON.stringify({metadata: {vulnerabilities: {total}}}),
    },
    outdated: {
      err: !!Object.keys(outdated).length ? exitError() : null,
      stdout: JSON.stringify(outdated),
    },
  };

  return {
    npm: (list, cbk) => {
      const answer = answers[list[0]];

      return cbk(answer.err, answer.stdout);
    },
  };
};
