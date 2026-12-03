/**
 * Role-Based Access Control (RBAC) Middleware
 * Strictly separates Student and University Admin sessions.
 */

function requireStudent(req, res, next) {
  if (!req.session || !req.session.student || req.session.student.role !== 'STUDENT') {
    return res.status(401).json({
      success: false,
      message: 'Authentication required. Please log in to your Student account.'
    });
  }
  req.student = req.session.student;
  return next();
}

function requireAdmin(req, res, next) {
  if (!req.session || !req.session.admin || req.session.admin.role !== 'UNIVERSITY_ADMIN') {
    return res.status(401).json({
      success: false,
      message: 'University Administrator authentication required.'
    });
  }
  req.admin = req.session.admin;
  return next();
}

function requireStudentOrAdmin(req, res, next) {
  if (req.session && req.session.admin && req.session.admin.role === 'UNIVERSITY_ADMIN') {
    req.admin = req.session.admin;
    req.actorRole = 'ADMIN';
    return next();
  }
  if (req.session && req.session.student && req.session.student.role === 'STUDENT') {
    req.student = req.session.student;
    req.actorRole = 'STUDENT';
    return next();
  }
  return res.status(401).json({
    success: false,
    message: 'Authentication required.'
  });
}

module.exports = {
  requireStudent,
  requireAdmin,
  requireStudentOrAdmin
};
