const {generateKeyPairSync} = require('node:crypto');
const {randomBytes} = require('node:crypto');
const {sign} = require('node:crypto');

const certBegin = '-----BEGIN CERTIFICATE-----';
const certEnd = '-----END CERTIFICATE-----';
const commonNameOid = '550403';
const dnsNameTag = 0x82;
const ecdsaWithSha256Oid = '2a8648ce3d040302';
const hexAsBuffer = hex => Buffer.from(hex, 'hex');
const ipAddressTag = 0x87;
const localhost = 'localhost';
const ipv4Loopback = '7f000001';
const ipv6Loopback = '00000000000000000000000000000001';
const makeKeys = () => generateKeyPairSync('ec', {namedCurve: 'prime256v1'});
const pemKey = key => key.export({format: 'pem', type: 'pkcs8'});
const pemLines = der => der.toString('base64').match(/.{1,64}/g);
const publicKeyDer = key => key.export({format: 'der', type: 'spki'});
const serialBytes = 16;
const signSha256 = (data, key) => sign('sha256', data, key);
const subjectAltNameOid = '551d11';
const tags = {
  bitString: 0x03,
  extensions: 0xa3,
  integer: 0x02,
  octetString: 0x04,
  oid: 0x06,
  sequence: 0x30,
  set: 0x31,
  utcTime: 0x17,
  utf8String: 0x0c,
  version: 0xa0,
};
const unusedBits = Buffer.alloc(1);
const skewMs = 1000 * 60 * 60 * 24;
const validityMs = 1000 * 60 * 60 * 24 * 365;
const versionThree = '02';

// DER encode the length of contents, using the long form when it is needed
const derLength = size => {
  if (size < 0x80) {
    return Buffer.from([size]);
  }

  if (size < 0x100) {
    return Buffer.from([0x81, size]);
  }

  return Buffer.from([0x82, size >> 8, size & 0xff]);
};

// DER encode an element of a type with its contents
const der = (tag, ...contents) => {
  const body = Buffer.concat(contents);

  return Buffer.concat([Buffer.from([tag]), derLength(body.length), body]);
};

// DER encode an object identifier
const oid = hex => der(tags.oid, hexAsBuffer(hex));

// DER encode a date as a UTC time: YYMMDDHHMMSSZ
const utcTime = date => {
  const digits = date.toISOString().slice(2, 19).replace(/[-T:]/g, '');

  return der(tags.utcTime, Buffer.from(`${digits}Z`));
};

// The algorithm that signs the certificate: ECDSA with SHA-256
const signatureAlgorithm = () => der(tags.sequence, oid(ecdsaWithSha256Oid));

// The certificate is issued by and to localhost
const localhostSubject = () => der(
  tags.sequence,
  der(
    tags.set,
    der(
      tags.sequence,
      oid(commonNameOid),
      der(tags.utf8String, Buffer.from(localhost))
    )
  )
);

// The certificate is valid from a day before now, allowing for clock skew,
// for a year, so a long running server keeps a valid certificate
const validity = now => der(
  tags.sequence,
  utcTime(new Date(now - skewMs)),
  utcTime(new Date(now + validityMs))
);

// A random positive serial number, so each certificate has its own
const randomSerial = () => {
  const serial = randomBytes(serialBytes);

  // The high bit is clear to be positive, the next set to be minimally encoded
  serial[0] = (serial[0] & 0x7f) | 0x40;

  return serial;
};

// Clients can connect by the localhost host name or either loopback address
const subjectAltNames = () => der(
  tags.sequence,
  oid(subjectAltNameOid),
  der(
    tags.octetString,
    der(
      tags.sequence,
      der(dnsNameTag, Buffer.from(localhost)),
      der(ipAddressTag, hexAsBuffer(ipv4Loopback)),
      der(ipAddressTag, hexAsBuffer(ipv6Loopback))
    )
  )
);

// The extensions of the certificate, which leave it unmarked as a CA so that
// clients which refuse CA certificates as server certificates accept it
const extensions = () => der(
  tags.extensions,
  der(tags.sequence, subjectAltNames())
);

// The part of the certificate that is signed
const toBeSigned = args => der(
  tags.sequence,
  der(tags.version, der(tags.integer, hexAsBuffer(versionThree))),
  der(tags.integer, randomSerial()),
  signatureAlgorithm(),
  localhostSubject(),
  validity(args.now),
  localhostSubject(),
  publicKeyDer(args.key),
  extensions()
);

// PEM encode a certificate, with the base64 in lines of 64 characters
const pemCertificate = der => {
  return [certBegin].concat(pemLines(der), certEnd, String()).join('\n');
};

/** Make a self-signed TLS certificate for a server on localhost

  {}

  @returns
  {
    cert: <PEM Encoded Certificate String>
    key: <PEM Encoded Private Key String>
  }
*/
module.exports = ({}) => {
  const {privateKey, publicKey} = makeKeys();

  const tbs = toBeSigned({key: publicKey, now: Date.now()});

  // The certificate is signed with its own key
  const certificate = der(
    tags.sequence,
    tbs,
    signatureAlgorithm(),
    der(tags.bitString, unusedBits, signSha256(tbs, privateKey))
  );

  return {cert: pemCertificate(certificate), key: pemKey(privateKey)};
};
