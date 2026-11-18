const {createPrivateKey} = require('node:crypto');
const {deepEqual} = require('node:assert').strict;
const test = require('node:test');
const {X509Certificate} = require('node:crypto');

const method = require('./../../tls/make_self_signed_cert');

// Describe a made certificate and check it against its own key
const describe = args => {
  const certificate = new X509Certificate(args.cert);

  const now = new Date();
  const nextMonth = new Date(Date.now() + 1000 * 60 * 60 * 24 * 30);

  return {
    is_ca: certificate.ca,
    is_current: new Date(certificate.validFrom) < now,
    is_for_localhost: certificate.checkHost('localhost') === 'localhost',
    is_for_ipv6_loopback: certificate.checkIP('::1') === '::1',
    is_for_loopback: certificate.checkIP('127.0.0.1') === '127.0.0.1',
    is_key: certificate.checkPrivateKey(createPrivateKey(args.key)),
    is_self_issued: certificate.checkIssued(certificate),
    is_self_signed: certificate.verify(certificate.publicKey),
    is_unexpired: new Date(certificate.validTo) > now,
    is_valid_next_month: new Date(certificate.validTo) > nextMonth,
    subject: certificate.subject,
  };
};

const tests = [
  {
    args: {},
    description: 'A certificate for localhost is signed by its own key',
    expected: {
      is_ca: false,
      is_current: true,
      is_for_ipv6_loopback: true,
      is_for_localhost: true,
      is_for_loopback: true,
      is_key: true,
      is_self_issued: true,
      is_self_signed: true,
      is_unexpired: true,
      is_valid_next_month: true,
      subject: 'CN=localhost',
    },
  },
];

tests.forEach(({args, description, expected}) => {
  return test(description, () => deepEqual(describe(method(args)), expected));
});

test('Certificates are made with their own serial numbers', () => {
  const serials = [method({}), method({})].map(({cert}) => {
    return new X509Certificate(cert).serialNumber;
  });

  return deepEqual(new Set(serials).size, serials.length);
});
