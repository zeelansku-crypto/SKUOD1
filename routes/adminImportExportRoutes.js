/**
 * University Admin — Excel & CSV Import/Export Routes
 */
const express = require('express');
const { requireAdmin } = require('../middleware/auth');
const { excelImportUpload } = require('../config/upload');
const {
  streamImportTemplate,
  importStudentDataFile,
  streamExportApplications
} = require('../services/excelService');

const router = express.Router();
router.use(requireAdmin);

// GET /api/admin/import/template
router.get('/import/template', async (_req, res, next) => {
  try {
    await streamImportTemplate(res);
  } catch (err) {
    return next(err);
  }
});

// POST /api/admin/import/students
router.post('/import/students', excelImportUpload.single('file'), async (req, res, next) => {
  try {
    if (!req.file) {
      return res.status(400).json({ success: false, message: 'Please upload an Excel (.xlsx) or CSV (.csv) file.' });
    }
    const summary = await importStudentDataFile(req.file.path, req.admin.id, req);
    return res.json({
      success: true,
      message: `Import complete: ${summary.importedCount} imported, ${summary.duplicateCount} duplicates, ${summary.invalidCount} invalid.`,
      summary
    });
  } catch (err) {
    return next(err);
  }
});

// GET /api/admin/export/applications
router.get('/export/applications', async (req, res, next) => {
  try {
    await streamExportApplications(req.query, res);
  } catch (err) {
    return next(err);
  }
});

module.exports = router;
