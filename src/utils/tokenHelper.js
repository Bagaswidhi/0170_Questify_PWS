const crypto = require('crypto');

const hashRefreshToken = (rawToken) => {
  return crypto
    .createHash('sha256')
    .update(String(rawToken))
    .digest('hex');
};

module.exports = { hashRefreshToken };