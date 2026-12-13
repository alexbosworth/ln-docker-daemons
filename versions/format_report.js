const columnGap = '  ';
const indent = '  ';
const {max} = Math;

// Lay out rows as columns, each as wide as its widest cell
const table = rows => {
  const widths = rows[0].map((_, i) => max(...rows.map(n => n[i].length)));

  return rows.map(row => {
    const cells = row.map((cell, i) => cell.padEnd(widths[i]));

    return indent + cells.join(columnGap).trimEnd();
  });
};

// Say what to do about an image
const statusOf = image => {
  if (!!image.is_behind) {
    return `Update to ${image.newest}`;
  }

  if (!!image.is_upstream_ahead) {
    return `${image.upstream.tag} has no image yet`;
  }

  return 'Up to date';
};

/** Lines of text that show a report of the versions check

  {
    report: <Check Versions Report Object>
  }

  @returns
  {
    lines: [<Line String>]
  }
*/
module.exports = args => {
  const header = ['Daemon', 'Pinned', 'Newest image', 'Release', 'Status'];

  const rows = args.report.images.map(image => [
    image.daemon,
    image.pinned,
    image.newest,
    !!image.upstream ? image.upstream.tag : '-',
    statusOf(image),
  ]);

  // Release notes are worth reading for anything that has moved on
  const notes = args.report.images.filter(image => {
    return !!image.upstream && (image.is_behind || image.is_upstream_ahead);
  });

  const missing = args.report.images.filter(image => {
    return !!image.newest_missing_platforms;
  });

  const dependencies = args.report.dependencies.map(n => {
    return `${indent}${n.dependency} ${n.current} -> ${n.latest}`;
  });

  const versions = args.report.release;

  const files = [
    `${indent}package.json: ${versions.version}`,
    `${indent}package-lock.json: ${versions.lock_version}`,
    `${indent}package-lock.json root: ${versions.lock_package_version}`,
    `${indent}CHANGELOG.md heading: ${versions.has_changelog_heading}`,
  ];

  const isReleaseReady = versions.is_consistent &&
    versions.has_changelog_heading;

  return {
    lines: [].concat(
      'Daemon images',
      '',
      table([header].concat(rows)),
      !notes.length ? [] : ['', 'Release notes to read', ''],
      notes.map(n => `${indent}${n.daemon}: ${n.upstream.url}`),
      !missing.length ? [] : ['', 'Newer tags without amd64 and arm64', ''],
      missing.map(n => `${indent}${n.daemon}: ${n.newest_missing_platforms}`),
      '',
      'Dependencies',
      '',
      !dependencies.length ? [`${indent}All up to date`] : dependencies,
      `${indent}Known vulnerabilities: ${args.report.vulnerabilities}`,
      '',
      'Package version',
      '',
      isReleaseReady ? [`${indent}${versions.version}, the same everywhere`] :
        files,
      '',
      args.report.is_up_to_date ? 'Up to date' : 'Something needs updating',
    ),
  };
};
