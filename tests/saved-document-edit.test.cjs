const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const app = fs.readFileSync('assets/js/app.js', 'utf8');
const personalPage = fs.readFileSync('pages/my-documents.html', 'utf8');

test('approved documents no longer expose metadata editors', () => {
  assert.doesNotMatch(personalPage, /btn-edit-doc-info/);
  assert.doesNotMatch(app, /mountSavedDocumentEditor|canEditSavedDocumentRecord/);
  for (const file of ['pages/admin/search.html', 'pages/dept-head/documents.html']) {
    const source = fs.readFileSync(file, 'utf8');
    assert.doesNotMatch(source, /mountSavedDocumentEditor/);
    assert.match(source, /d\.status === 'pending' \? `<button[\s\S]*?data-action="assign-doctype"/);
  }
});

test('review queue saves public/internal visibility separately from approval', () => {
  assert.match(app, /<option value="public">Công khai<\/option><option value="department">Nội bộ khoa/);
  assert.match(app, /Lưu thông tin \(chưa duyệt\)/);
  assert.match(app, />Duyệt hồ sơ<\/button>/);
  assert.match(app, /const saveMetadata = async \(\) =>/);
  assert.match(app, /'securityLevel','authorName','description','visibility'/);
  assert.match(app, /Hồ sơ vẫn đang chờ duyệt/);
  assert.match(app, /await api\.patch\(`\/documents\/\$\{encodeURIComponent\(detail\.id\)\}\/approve`, \{\}\)/);
  assert.match(app, /if \(hasUnsavedChanges\)/);
  const saveHandlerStart = app.indexOf('const saveMetadata = async () =>');
  const saveHandlerEnd = app.indexOf("form.querySelector('[data-save]').onclick", saveHandlerStart);
  assert.ok(saveHandlerEnd > saveHandlerStart);
  assert.doesNotMatch(app.slice(saveHandlerStart, saveHandlerEnd), /\/approve/);
  for (const file of ['pages/approval.html', 'pages/admin/queue.html', 'pages/dept-head/queue.html']) {
    assert.match(fs.readFileSync(file, 'utf8'), /app\.js\?v=pending-visibility-1/);
  }
});
