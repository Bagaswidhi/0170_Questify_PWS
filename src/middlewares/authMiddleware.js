const jwt = require('jsonwebtoken');

const verifyToken = (req, res, next) => {
  const authHeader = req.headers['authorization'];
  const token = authHeader && authHeader.startsWith('Bearer ')
    ? authHeader.split(' ')[1]
    : null;

  if (!token) {
    return res.status(401).json({
      status: 'error',
      message: 'Akses ditolak. Access Token tidak ditemukan.',
    });
  }

  try {
    const decoded = jwt.verify(token, process.env.JWT_ACCESS_SECRET);
    req.user = decoded; // Berisi { id_akun, email, role, nomor_induk }
    next();
  } catch (err) {
    return res.status(401).json({
      status: 'error',
      message: 'Access Token tidak valid atau sudah kedaluwarsa.',
    });
  }
};

const authorizeRoles = (...allowedRoles) => {
  return (req, res, next) => {
    if (!req.user || !allowedRoles.includes(req.user.role)) {
      return res.status(403).json({
        status: 'error',
        message: `Akses terlarang. Fitur ini hanya untuk peran: ${allowedRoles.join(', ')}.`,
      });
    }
    next();
  };
};

module.exports = { verifyToken, authorizeRoles };