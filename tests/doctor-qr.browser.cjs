/* Browser regression using demo data only. PLAYWRIGHT_MODULE points at an existing test installation. */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const base = process.env.AUDIT_APP_URL || 'http://127.0.0.1:8093';
const artifacts = '.expo/agent-cli/indoor-audit';
fs.mkdirSync(artifacts, { recursive: true });
(async () => {
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: 1600, height: 1200 } });
  const errors = [], checks = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const record = (name) => { checks.push(name); console.log('PASS ' + name); };
  async function choose(label, option) {
    await page.getByRole('button', { name: new RegExp('^' + label.replaceAll('(', '\\(').replaceAll(')', '\\)') + ':') }).click();
    await page.getByText(option, { exact: true }).last().click();
  }
  async function login(role) {
    await page.getByRole('button', { name: role, exact: true }).click();
    await page.getByRole('button', { name: 'Đăng nhập', exact: true }).click();
    await page.waitForURL(role === 'Quản trị' ? /\/admin$/ : /\/client$/);
  }
  try {
    await page.goto(base); await login('Quản trị');
    await page.getByRole('link', { name: /Bác sĩ$/ }).click();
    await page.getByText('BS. Trần Thị Bích Ngọc', { exact: true }).first().click();
    await page.getByRole('button', { name: 'Chỉnh sửa', exact: true }).click();
    await choose('Bước 1: Chi nhánh làm việc', 'ClinicCare Quận 1 (Trụ sở chính)');
    await choose('Bước 2: Tòa nhà', 'Tòa nhà A (Khu Khám Bệnh Chính) (A)');
    await choose('Bước 3: Tầng (có bản đồ chính thức)', 'Tầng 1 (F1)');
    await choose('Bước 4: Phòng khám trên bản đồ đã xuất bản', 'P.110 · Phòng khám Nhi khoa 110');
    await page.getByRole('textbox', { name: 'Họ và tên', exact: true }).fill('Bác sĩ kiểm thử đổi phòng');
    await page.getByRole('button', { name: 'Lưu thay đổi', exact: true }).click();
    await page.getByText('Đã cập nhật bác sĩ và phòng khám', { exact: true }).waitFor();
    await page.getByRole('button', { name: 'Chỉnh sửa', exact: true }).click();
    assert.equal(await page.getByRole('textbox', { name: 'Họ và tên', exact: true }).inputValue(), 'Bác sĩ kiểm thử đổi phòng');
    await page.getByRole('button', { name: /^Bước 4:/ }).filter({ hasText: 'P.110' }).waitFor();
    record('doctor name and room persist after reopening the form');
    await page.getByRole('textbox', { name: 'Số điện thoại', exact: true }).fill('123');
    await page.getByRole('button', { name: 'Lưu thay đổi', exact: true }).click();
    await page.getByText('Thông tin chưa hợp lệ', { exact: true }).waitFor();
    assert.match(page.url(), /doctor-form/);
    record('invalid doctor phone blocks save and keeps the form');
    await page.getByRole('link', { name: /Bản đồ nội viện/ }).click();
    await page.getByText('Lối đi & QR', { exact: true }).click();
    await page.getByRole('button', { name: 'Phòng khám', exact: true }).click();
    await choose('Phòng / quầy liên kết QR', 'P.110 · Phòng khám Nhi khoa 110');
    await page.getByRole('textbox', { name: 'Tên điểm / Nhãn QR *', exact: true }).fill('QR nhãn A');
    await page.getByRole('button', { name: 'Sinh mã QR mới', exact: true }).click();
    await page.getByText('Đã lưu mã QR định vị', { exact: true }).waitFor();
    await page.getByRole('textbox', { name: 'Tên điểm / Nhãn QR *', exact: true }).fill('QR nhãn B');
    await page.getByRole('button', { name: 'Sinh mã QR mới', exact: true }).click();
    await page.waitForTimeout(200);
    const rows = page.locator('[data-testid^="location-qr-row-"]');
    const rowA = rows.filter({ hasText: 'QR nhãn A' });
    const rowB = rows.filter({ hasText: 'QR nhãn B' });
    const tokenA = (await rowA.innerText()).match(/CCQR:v1:[A-Za-z0-9_-]+/)[0];
    const tokenB = (await rowB.innerText()).match(/CCQR:v1:[A-Za-z0-9_-]+/)[0];
    await rowA.getByRole('button', { name: 'Thay thế', exact: true }).click();
    await page.getByText('Đã tạo mã QR thay thế', { exact: true }).waitFor();
    assert.match(await rows.filter({ hasText: tokenA }).innerText(), /Đã thay thế/);
    assert.equal(await rows.filter({ hasText: tokenA }).getByRole('button', { name: 'Cấp lại', exact: true }).count(), 0);
    assert.match(await rows.filter({ hasText: tokenB }).innerText(), /Đang hiệu lực/);
    const newRow = rows.filter({ hasText: 'QR nhãn A' }).filter({ hasText: 'Đang hiệu lực' });
    const newToken = (await newRow.innerText()).match(/CCQR:v1:[A-Za-z0-9_-]+/)[0];
    assert.notEqual(newToken, tokenA);
    await page.screenshot({ path: artifacts + '/qr-scoped-replacement.png' });
    record('replace QR A persists immediately; QR B remains active; old A has no reissue button');
    const qrImageUri = await page.getByRole('img', { name: 'QR nhãn A', exact: true }).last().getAttribute('src');
    const qrPng = Buffer.from(qrImageUri.split(',')[1], 'base64');
    await page.getByRole('button', { name: 'Đăng xuất', exact: true }).click();
    await page.getByRole('button', { name: 'Đăng xuất', exact: true }).last().click();
    await login('Bệnh nhân');
    await page.getByRole('link', { name: /Tìm phòng nội viện/ }).click();
    await page.getByRole('button', { name: /Quét mã QR/ }).first().click();
    const qrInput = page.getByRole('textbox', { name: /Mã QR|mã QR|Dán mã/ });
    await qrInput.fill(newToken);
    await page.getByRole('button', { name: /Xác thực|Xác định vị trí/ }).click();
    await page.getByText('Đã xác thực mã QR định vị', { exact: true }).waitFor();
    record('patient verifies newly issued QR and resolves its physical room');
    await page.getByRole('button', { name: /Quét mã QR/ }).first().click();
    const chooserReady = page.waitForEvent('filechooser');
    await page.getByRole('button', { name: 'Quét từ ảnh QR', exact: true }).click();
    const chooser = await chooserReady;
    await chooser.setFiles({ name: 'fresh-qr.png', mimeType: 'image/png', buffer: qrPng });
    await page.getByRole('textbox', { name: 'Mã QR định vị', exact: true }).waitFor({ state: 'hidden' });
    record('actual generated QR PNG is decoded by Expo and resolves the patient position');
    assert.deepEqual(errors, []);
    fs.writeFileSync(artifacts + '/doctor-qr-results.json', JSON.stringify({ checks, errors }, null, 2));
  } catch (error) {
    fs.writeFileSync(artifacts + '/doctor-qr-failure.txt', await page.locator('body').innerText());
    await page.screenshot({ path: artifacts + '/doctor-qr-failure.png', fullPage: true });
    fs.writeFileSync(artifacts + '/doctor-qr-results.json', JSON.stringify({ checks, errors, failure: error.message }, null, 2));
    throw error;
  } finally { await browser.close(); }
})().catch((error) => { console.error(error.stack); process.exitCode = 1; });
