/* Run against a demo-only Metro server. Reuses an existing Playwright installation. */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const root = process.env.AUDIT_APP_URL || 'http://127.0.0.1:8094';
const artifacts = '.expo/agent-cli/branch-room-audit';
fs.mkdirSync(artifacts, { recursive: true });
(async () => {
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: 1440, height: 1100 } });
  const errors = [], checks = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const record = (name) => { checks.push(name); console.log('PASS ' + name); };
  async function choose(label, text) {
    const button = page.getByRole('button', { name: new RegExp('^' + label + ':') });
    await button.click();
    await page.getByText(text, { exact: true }).last().click();
  }
  try {
    await page.goto(root);
    await page.getByRole('button', { name: 'Quản trị', exact: true }).click();
    await page.getByRole('button', { name: 'Đăng nhập', exact: true }).click();
    await page.waitForURL(/\/admin$/);
    await page.getByRole('link', { name: /Bản đồ nội viện/ }).click();
    const versionSelector = page.getByRole('button', { name: /^Phiên bản đang hiển thị:/ });
    await versionSelector.filter({ hasText: 'v1' }).waitFor();
    await page.getByRole('button', { name: 'Tạo bản nháp mới', exact: true }).first().click();
    await versionSelector.filter({ hasText: 'v2' }).waitFor();
    await page.getByRole('button', { name: 'Tạo bản nháp mới', exact: true }).first().click();
    await versionSelector.filter({ hasText: 'v3' }).waitFor();
    await page.reload();
    // Demo accounts intentionally sign out on a full reload; the map preference must survive it.
    await page.getByRole('button', { name: 'Quản trị', exact: true }).click();
    await page.getByRole('button', { name: 'Đăng nhập', exact: true }).click();
    await page.waitForURL(/\/admin$/);
    await page.getByRole('link', { name: /Bản đồ nội viện/ }).click();
    await versionSelector.filter({ hasText: 'v3' }).waitFor();
    await page.getByText(/Bệnh nhân đang xem bản chính thức v1/).waitFor();
    await page.screenshot({ path: artifacts + '/selected-version-3.png' });
    record('version 3 stays selected after reload; official patient version is shown separately');
    await page.getByRole('link', { name: /Tòa nhà, tầng & phòng/ }).click();
    await page.getByRole('tab', { name: /^Phòng/ }).first().click();
    await page.getByRole('button', { name: 'Thêm phòng', exact: true }).click();
    await page.getByRole('textbox', { name: 'Mã', exact: true }).fill('UI-900');
    await page.getByRole('textbox', { name: 'Tên', exact: true }).fill('Phòng kiểm thử đồng bộ');
    await page.getByRole('button', { name: 'Lưu danh mục', exact: true }).click();
    await page.getByText('UI-900 · Phòng kiểm thử đồng bộ', { exact: true }).waitFor();
    await page.getByRole('button', { name: /Phòng kiểm thử đồng bộ/ }).waitFor();
    record('a new branch room appears immediately in the list and floor plan');
    const row = page.getByText('UI-900 · Phòng kiểm thử đồng bộ', { exact: true }).locator('..');
    await row.getByRole('button', { name: 'Sửa', exact: true }).click();
    await page.getByRole('textbox', { name: 'Tên', exact: true }).fill('Phòng đã đổi tên');
    await page.getByRole('button', { name: 'Lưu danh mục', exact: true }).click();
    await page.getByText('UI-900 · Phòng đã đổi tên', { exact: true }).waitFor();
    await page.getByRole('button', { name: 'Mở sơ đồ 2D/3D', exact: true }).click();
    await versionSelector.filter({ hasText: 'v3' }).waitFor();
    await page.getByRole('button', { name: /Phòng đã đổi tên/ }).waitFor();
    record('editing the shared room updates the selected version 3 drawing');
    await page.getByRole('link', { name: /Tòa nhà, tầng & phòng/ }).click();
    await page.getByRole('tab', { name: /^Phòng/ }).first().click();
    await page.getByText('UI-900 · Phòng đã đổi tên', { exact: true }).locator('..').getByRole('button', { name: 'Xóa', exact: true }).click();
    await page.getByRole('button', { name: 'Xóa', exact: true }).last().click();
    await page.getByText('UI-900 · Phòng đã đổi tên', { exact: true }).filter({ visible: true }).waitFor({ state: 'hidden' });
    assert.equal(await page.getByRole('button', { name: /Phòng đã đổi tên/ }).count(), 0);
    record('deleting an unused room removes it from list and plan immediately');
    for (const width of [390, 768, 1440]) {
      await page.setViewportSize({ width, height: 1000 });
      await page.getByRole('tab', { name: /^Phòng/ }).click();
      await page.getByRole('button', { name: /Phòng khám Nội tổng quát 105/ }).filter({ visible: true }).waitFor();
      await page.screenshot({ path: artifacts + '/structure-' + width + '.png' });
    }
    await page.setViewportSize({ width: 1440, height: 1100 });
    await choose('Tòa nhà', 'B · Tòa nhà B (Khu Cận Lâm Sàng)');
    await page.getByRole('button', { name: 'Thêm phòng', exact: true }).click();
    await page.getByRole('textbox', { name: 'Mã', exact: true }).fill('UI-B900');
    await page.getByRole('textbox', { name: 'Tên', exact: true }).fill('Phòng ở tòa B');
    await page.getByRole('button', { name: 'Lưu danh mục', exact: true }).click();
    const bRow=page.getByText('UI-B900 · Phòng ở tòa B',{exact:true}).locator('..');
    await bRow.getByRole('button',{name:'Vị trí trên sơ đồ',exact:true}).click();
    await page.getByRole('button',{name:/Phòng ở tòa B/}).waitFor();
    assert.equal(new URL(page.url()).searchParams.get('buildingId'),'bld-b1-b');
    assert.equal(new URL(page.url()).searchParams.get('floorId'),'fl-b1-b1');
    record('room action opens the exact building B and floor in the remembered version');
    assert.deepEqual(errors, []);
  } catch (error) {
    await page.screenshot({ path: artifacts + '/failure.png', fullPage: true });
    fs.writeFileSync(artifacts + '/failure.txt', await page.locator('body').innerText());
    throw error;
  } finally {
    fs.writeFileSync(artifacts + '/results.json', JSON.stringify({ checks, errors }, null, 2));
    await browser.close();
  }
})().catch((error) => { console.error(error.stack); process.exitCode = 1; });
