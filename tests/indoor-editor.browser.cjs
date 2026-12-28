/* Run against a demo Metro server (EXPO_NO_DOTENV=1). Uses an existing Playwright installation. */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const root = process.env.AUDIT_APP_URL || 'http://127.0.0.1:8093';
const artifacts = '.expo/agent-cli/indoor-audit';
fs.mkdirSync(artifacts, { recursive: true });
(async () => {
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: 1600, height: 1200 } });
  const errors = [], checks = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const record = (name) => { checks.push(name); console.log('PASS ' + name); };
  try {
    await page.goto(root);
    await page.getByRole('button', { name: 'Quản trị', exact: true }).click();
    await page.getByRole('button', { name: 'Đăng nhập', exact: true }).click();
    await page.waitForURL(/\/admin$/);
    await page.getByRole('link', { name: /Bản đồ nội viện/ }).click();
    await page.getByRole('button', { name: 'P.105', exact: true }).click();
    const name = page.getByRole('textbox', { name: 'Tên hiển thị', exact: true });
    await name.fill('Phòng nội soi kiểm thử 105');
    assert.equal(await name.inputValue(), 'Phòng nội soi kiểm thử 105');
    const width = page.getByRole('textbox', { name: 'Chiều dài (m)', exact: true });
    const originalWidth = await width.inputValue();
    await width.fill('');
    assert.equal(await width.inputValue(), '');
    await width.fill(originalWidth);
    await page.getByRole('button', { name: 'Áp dụng thông số', exact: true }).click();
    await page.getByRole('button', { name: /^Lưu bản chính thức/ }).click();
    await page.getByText('Đã cập nhật bản đồ chính thức', { exact: true }).waitFor();
    record('official object name/geometry fields can be cleared, entered and saved');
    await page.getByRole('button', { name: 'Phóng to bản đồ', exact: true }).click({ clickCount: 3, delay: 100 });
    await page.getByText(/Tầng 1 · 40m × 24m · 175%/).waitFor();
    await page.getByRole('button', { name: 'Xem toàn bộ tầng', exact: true }).click();
    record('2D zoom and recenter buttons');
    await page.getByRole('button', { name: 'Chỉnh kích thước bản đồ', exact: true }).click();
    await page.getByRole('textbox', { name: 'Chiều dài bản đồ (m)', exact: true }).fill('80');
    await page.getByRole('textbox', { name: 'Chiều rộng bản đồ (m)', exact: true }).fill('50');
    await page.getByRole('button', { name: 'Áp dụng kích thước mới', exact: true }).click();
    await page.getByText(/Tầng 1 · 80m × 50m/).waitFor();
    record('floor can expand and drawing rescales');
    await page.getByRole('button', { name: 'Tạo bản nháp mới', exact: true }).click();
    await page.getByRole('button', { name: 'Lưu nháp', exact: true }).waitFor();
    await page.getByRole('button', { name: '+ Tiện ích', exact: true }).click();
    const canvas = page.getByTestId('indoor-canvas-2d');
    await canvas.scrollIntoViewIfNeeded();
    const bounds = await canvas.boundingBox();
    // Fit mode uses 16px padding. This is a blank point inside the expanded floor.
    const scale = Math.min((bounds.width - 32) / 80, (bounds.height - 32) / 50);
    const x = (bounds.width - 80 * scale) / 2 + 62 * scale;
    const y = (bounds.height - 50 * scale) / 2 + 35 * scale;
    await canvas.click({ position: { x, y } });
    await page.getByRole('textbox', { name: 'Tên hiển thị', exact: true }).fill('Đối tượng mới kiểm thử');
    await page.getByRole('button', { name: /^Lưu nháp/ }).click();
    await page.getByText('Đã lưu bản nháp', { exact: true }).waitFor();
    record('new components can be placed and incomplete routing drafts can be saved');
    await page.getByRole('button', { name: 'Chọn / Kéo thả', exact: true }).click();
    const component = page.getByRole('button', { name: /Tiện ích.*Đối tượng mới kiểm thử/ });
    const componentTestId = await component.getAttribute('data-testid');
    await component.scrollIntoViewIfNeeded();
    const beforeX = Number(await page.getByRole('textbox', { name: 'Tọa độ X (m)', exact: true }).inputValue());
    const objectBounds = await component.boundingBox();
    await page.mouse.move(objectBounds.x + objectBounds.width / 2, objectBounds.y + objectBounds.height / 2);
    await page.mouse.down();
    await page.mouse.move(objectBounds.x + objectBounds.width / 2 + 18, objectBounds.y + objectBounds.height / 2, { steps: 8 });
    await page.mouse.up();
    await page.waitForTimeout(200);
    assert.ok(Number(await page.getByRole('textbox', { name: 'Tọa độ X (m)', exact: true }).inputValue()) > beforeX);
    record('2D object drag updates actual coordinates');
    await page.getByText('3D', { exact: true }).click();
    const component3d = page.getByTestId(componentTestId.replace('indoor-object-', 'indoor-object-3d-'));
    await component3d.scrollIntoViewIfNeeded();
    const before3dX = Number(await page.getByRole('textbox', { name: 'Tọa độ X (m)', exact: true }).inputValue());
    const block = await component3d.boundingBox();
    await page.mouse.move(block.x + block.width / 2, block.y + block.height / 2);
    await page.mouse.down();
    await page.mouse.move(block.x + block.width / 2 + 14, block.y + block.height / 2, { steps: 8 });
    await page.mouse.up();
    await page.waitForTimeout(200);
    assert.notEqual(Number(await page.getByRole('textbox', { name: 'Tọa độ X (m)', exact: true }).inputValue()), before3dX);
    record('3D object drag updates actual coordinates');
    await page.getByText('2D', { exact: true }).click();

    await page.getByRole('button', { name: 'Xóa', exact: true }).click();
    await page.getByRole('button', { name: /^Lưu nháp/ }).click();
    await page.getByText('Đã lưu bản nháp', { exact: true }).waitFor();
    await page.getByText(/^26 đối tượng · 26 điểm định tuyến · 30 đoạn đường/).waitFor();
    record('drawing component deletion persists and removes its orphan doorway');
    await page.getByText('3D', { exact: true }).click();
    await page.getByRole('button', { name: 'Phóng to 3D', exact: true }).click();
    await page.getByRole('button', { name: 'Thu nhỏ 3D', exact: true }).click();
    await page.getByRole('button', { name: '+ Phòng khám', exact: true }).waitFor();
    await page.screenshot({ path: artifacts + '/editor-3d.png' });
    record('3D zoom controls and component palette');
    await page.getByRole('button', { name: '+ Tiện ích', exact: true }).click();
    const canvas3d = page.getByTestId('indoor-canvas-3d');
    await canvas3d.scrollIntoViewIfNeeded();
    const c3 = await canvas3d.boundingBox();
    const projectedScale = Math.min(c3.width / (80 * 1.45), (c3.height - 60) / (50 * 1.3 + 3 * 10.5 * 0.85));
    const yaw = -32 * Math.PI / 180, pitch = 52 * Math.PI / 180;
    await canvas3d.click({ position: {
      x: c3.width / 2 + ((62 - 40) * Math.cos(yaw) - (35 - 25) * Math.sin(yaw)) * projectedScale,
      y: c3.height * 0.62 + 28 + ((62 - 40) * Math.sin(yaw) + (35 - 25) * Math.cos(yaw)) * Math.cos(pitch) * projectedScale,
    }});
    await page.getByRole('textbox', { name: 'Tên hiển thị', exact: true }).fill('Thành phần thêm từ 3D');
    await page.getByRole('button', { name: /^Lưu nháp/ }).click();
    await page.getByText('Đã lưu bản nháp', { exact: true }).waitFor();
    record('component can be placed directly on 3D floor and saved');

    await page.getByText('Phiên bản (2)', { exact: true }).click();
    // Use the final delete action: the first version in this demo is the official map.
    await page.getByRole('button', { name: 'Xóa', exact: true }).last().click();
    await page.getByRole('button', { name: 'Xác nhận xóa', exact: true }).click();
    await page.getByText('Đã xóa phiên bản v2', { exact: true }).waitFor();
    record('draft version deletion confirmation and result');
    await page.screenshot({ path: artifacts + '/versions-after-delete.png' });
    assert.deepEqual(errors, []);
    fs.writeFileSync(artifacts + '/browser-results.json', JSON.stringify({ checks, errors }, null, 2));
  } catch (error) {
    await page.screenshot({ path: artifacts + '/failure.png', fullPage: true });
    fs.writeFileSync(artifacts + '/failure.txt', await page.locator('body').innerText());
    fs.writeFileSync(artifacts + '/browser-results.json', JSON.stringify({ checks, errors, failure: error.message }, null, 2));
    throw error;
  } finally { await browser.close(); }
})().catch((error) => { console.error(error.stack); process.exitCode = 1; });
