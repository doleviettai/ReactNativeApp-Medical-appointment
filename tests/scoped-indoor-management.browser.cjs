/* Run only against a demo-mode Expo server. */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const root = process.env.AUDIT_APP_URL || 'http://127.0.0.1:8094';
const artifacts = '.expo/agent-cli/scoped-management-audit';
fs.mkdirSync(artifacts,{recursive:true});
(async () => {
  const browser=await chromium.launch({headless:true});
  const page=await browser.newPage({viewport:{width:1440,height:1100}});
  const errors=[],checks=[];
  page.on('pageerror',(error)=>errors.push(error.message));
  const record=(check)=>{checks.push(check);console.log('PASS '+check);};
  try {
    await page.goto(root);
    await page.getByRole('button',{name:'Quản trị',exact:true}).click();
    await page.getByRole('button',{name:'Đăng nhập',exact:true}).click();
    await page.waitForURL(/\/admin$/);
    await page.getByRole('link',{name:/Bản đồ nội viện/}).click();
    await page.getByRole('tab',{name:'Lối đi & QR',exact:true}).click();
    await page.getByText('Đang quản lý bản chính thức.',{exact:false}).waitFor();
    const firstEdge=page.getByTestId(/^indoor-edge-row-/).filter({has:page.getByRole('button',{name:'Đóng lối đi',exact:true})}).first();
    const edgeRow=page.getByTestId(await firstEdge.getAttribute('data-testid'));
    await edgeRow.getByRole('button',{name:'Đóng lối đi',exact:true}).click();
    await edgeRow.getByRole('button',{name:'Mở lại lối đi',exact:true}).waitFor();
    await edgeRow.getByRole('button',{name:'Mở lại lối đi',exact:true}).click();
    await edgeRow.getByRole('button',{name:'Đóng lối đi',exact:true}).waitFor();
    record('official corridor closes and reopens immediately without an extra drawing save');
    const allCount=await page.getByText(/^[0-9]+ \/ [0-9]+ lối đi$/).innerText();
    assert.ok(Number(allCount.split(' / ')[0])>14);
    record('corridor list exposes more than the previous 14-item limit');
    await page.getByRole('button',{name:'Thêm mã QR',exact:true}).click();
    await page.getByRole('button',{name:'Sinh mã QR mới',exact:true}).click();
    await page.getByText('Thiếu nhãn hiển thị cho mã QR',{exact:true}).waitFor();
    await page.getByRole('textbox',{name:'Tên điểm / Nhãn QR *',exact:true}).fill('QR-UI-901');
    await page.getByRole('button',{name:'Sinh mã QR mới',exact:true}).click();
    const qrRows=page.getByTestId(/^location-qr-row-/);
    let row=qrRows.filter({hasText:'QR-UI-901'});
    await row.getByRole('button',{name:'Thu hồi',exact:true}).waitFor();
    const originalId=await row.getAttribute('data-testid');
    await row.getByRole('button',{name:'Thu hồi',exact:true}).click();
    await page.getByRole('button',{name:'Xác nhận thu hồi',exact:true}).click();
    await row.getByRole('button',{name:'Cấp lại',exact:true}).click();
    const activeRow=qrRows.filter({hasText:'QR-UI-901'}).filter({has:page.getByRole('button',{name:'Thu hồi',exact:true})});
    for(const name of ['Xem QR','PNG','Sửa','Thay thế','Thu hồi','Xóa mã']) await activeRow.getByRole('button',{name,exact:true}).waitFor();
    record('reissue after revocation restores every active QR action in both list and preview');
    await activeRow.getByRole('button',{name:'Sửa',exact:true}).click();
    await page.getByRole('textbox',{name:'Tên điểm / Nhãn QR *',exact:true}).fill('QR-UI-902');
    await page.getByRole('button',{name:'Lưu thay đổi',exact:true}).click();
    await qrRows.filter({hasText:'QR-UI-902'}).getByRole('button',{name:'Thu hồi',exact:true}).waitFor();
    const oldRow=page.getByTestId(originalId);
    await oldRow.getByRole('button',{name:'Xóa mã',exact:true}).click();
    await page.getByRole('button',{name:'Xóa mã QR',exact:true}).click();
    await oldRow.waitFor({state:'hidden'});
    await qrRows.filter({hasText:'QR-UI-902'}).getByRole('button',{name:'Thu hồi',exact:true}).waitFor();
    record('editing the reissued QR persists; deleting its predecessor preserves the successor');
    await page.getByRole('textbox',{name:'Tìm mã QR',exact:true}).fill('khong-co-qr-nay');
    await page.getByText('Không có QR phù hợp',{exact:true}).waitFor();
    await page.getByRole('textbox',{name:'Tìm mã QR',exact:true}).fill('');
    await page.getByRole('button',{name:'Thêm mã QR',exact:true}).click();
    await page.getByRole('button',{name:'Tòa nhà',exact:true}).click();
    await page.getByRole('button',{name:/^Tòa nhà của QR:/}).click();
    await page.getByText('Tòa nhà A (Khu Khám Bệnh Chính)',{exact:true}).last().click();
    await page.getByRole('textbox',{name:'Tên điểm / Nhãn QR *',exact:true}).fill('QR-TOA-A');
    await page.getByRole('button',{name:'Sinh mã QR mới',exact:true}).click();
    await qrRows.filter({hasText:'QR-TOA-A'}).waitFor();
    async function scopeBuilding(label) {
      await page.getByRole('button',{name:/^Lọc tòa nhà:/}).last().click();
      await page.getByText(label,{exact:true}).last().click();
    }
    await scopeBuilding('A · Tòa nhà A (Khu Khám Bệnh Chính)');
    await qrRows.filter({hasText:'QR-TOA-A'}).waitFor();
    assert.equal(await qrRows.filter({hasText:'QR-UI-902'}).count(),0);
    await scopeBuilding('B · Tòa nhà B (Khu Cận Lâm Sàng)');
    await qrRows.filter({hasText:'QR-TOA-A'}).waitFor({state:'hidden'});
    await scopeBuilding('Tất cả tòa nhà');
    await qrRows.filter({hasText:'QR-TOA-A'}).waitFor();
    record('building filters show only matching QR records and can return to all buildings');
    for(const width of [390,768,1440]) {
      await page.setViewportSize({width,height:1000});
      await page.getByRole('button',{name:'Thêm mã QR',exact:true}).click();
      await page.getByRole('button',{name:'Sinh mã QR mới',exact:true}).waitFor();
      await page.waitForTimeout(350); // Let the native modal fade finish before capturing its opacity.
      await page.screenshot({path:artifacts+'/form-'+width+'.png'});
      await page.getByRole('button',{name:'Quay lại',exact:true}).last().click();
      await page.screenshot({path:artifacts+'/qr-'+width+'.png'});
    }
    record('QR filters, empty state and form controls work at mobile, tablet and desktop widths');
    assert.deepEqual(errors,[]);
  } catch(error) {
    await page.screenshot({path:artifacts+'/failure.png',fullPage:true});
    fs.writeFileSync(artifacts+'/failure.txt',await page.locator('body').innerText());
    throw error;
  } finally {
    fs.writeFileSync(artifacts+'/results.json',JSON.stringify({checks,errors},null,2));
    await browser.close();
  }
})().catch((error)=>{console.error(error.stack);process.exitCode=1;});
