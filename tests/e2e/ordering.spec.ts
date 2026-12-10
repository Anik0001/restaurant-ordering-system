import { expect, test, type Page } from '@playwright/test';

const CUSTOMER = 'http://localhost:4173';
const ADMIN = 'http://localhost:4174/admin';
const OWNER = { email: 'owner@example.test', password: 'Owner-Password-123!' };

async function adminLogin(page: Page) {
  await page.goto(`${ADMIN}/login`);
  await page.getByLabel('Email').fill(OWNER.email);
  await page.getByLabel('Password').fill(OWNER.password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('heading', { name: 'Dashboard' })).toBeVisible();
}

/** Admin navigation lives in a drawer on phone-sized viewports. */
async function adminNav(page: Page, name: string) {
  const opener = page.getByRole('button', { name: 'Open menu' });
  if (await opener.isVisible()) await opener.click();
  await page.getByRole('link', { name, exact: true }).click();
}

test.describe.serial('student ordering → payment → delivery', () => {
  let orderUrl = '';
  let orderNumber = '';

  test('menu shows photos, prices and stock states', async ({ page }) => {
    await page.goto(`${CUSTOMER}/menu`);
    const chicken = page.getByTestId('menu-item').filter({ hasText: 'Chicken Rice' });
    await expect(chicken).toContainText('RM10.00');
    await expect(chicken.locator('img')).toHaveJSProperty('complete', true);
    const nasi = page.getByTestId('menu-item').filter({ hasText: 'Nasi Lemak' });
    await expect(nasi).toContainText('SOLD OUT');
    await expect(nasi.getByRole('button', { name: 'Add' })).toHaveCount(0);
    await expect(page.getByTestId('menu-item').filter({ hasText: 'Fried Rice' })).toContainText(
      'Only 3 left!',
    );
  });

  test('cart, validation, mock payment and confirmation', async ({ page }) => {
    await page.goto(`${CUSTOMER}/menu`);
    const chicken = page.getByTestId('menu-item').filter({ hasText: 'Chicken Rice' });
    await chicken.getByRole('button', { name: 'Add' }).click();
    await chicken.getByRole('button', { name: 'Add one Chicken Rice' }).click();
    await page
      .getByTestId('menu-item')
      .filter({ hasText: 'Teh Tarik' })
      .getByRole('button', { name: 'Add' })
      .click();
    await page.getByRole('link', { name: /View cart/ }).click();
    // 2 × 10.00 + 2.50 + 1.00 delivery
    await expect(page.getByTestId('cart-total')).toHaveText('RM23.50');
    await page.getByRole('button', { name: 'Checkout' }).click();

    await page.getByLabel('Full name').fill('Ali Ahmad');
    await page.getByLabel('Phone number').fill('12345');
    await page.getByRole('button', { name: /^Pay/ }).click();
    await expect(page.getByText('Enter a valid Malaysian mobile number')).toBeVisible();
    await expect(page.getByText('Please choose your building')).toBeVisible();

    await page.getByLabel('Phone number').fill('012-345 6789');
    await page.getByLabel('Delivery building').selectOption({ label: 'LY6' });
    await page.getByLabel('Room or floor (optional)').fill('Level 3');
    await page.getByRole('button', { name: 'Pay RM23.50' }).click();

    // Emulator-only hosted checkout.
    await expect(page.getByRole('heading', { name: 'Sandbox payment' })).toBeVisible();
    await expect(page.getByText('Amount: RM23.50')).toBeVisible();
    await page.getByRole('button', { name: /^Pay RM23.50/ }).click();

    await expect(page).toHaveURL(/\/order\/[A-Za-z0-9_-]{43}$/);
    await expect(page.getByText('Paid', { exact: true })).toBeVisible();
    await expect(page.getByText('Order confirmed')).toBeVisible();
    orderNumber = (await page.getByTestId('order-number').innerText()).replace('#', '');
    orderUrl = page.url();
  });

  test('order links require the exact token', async ({ page }) => {
    await page.goto(`${CUSTOMER}/order/${'A'.repeat(43)}`);
    await expect(page.getByText('Order not found', { exact: true })).toBeVisible();
    await page.goto(`${CUSTOMER}/order/${orderNumber}`);
    await expect(page.getByText('Order not found', { exact: true })).toBeVisible();
  });

  test('admin sees the paid order, groups by building and marks delivered', async ({ page }) => {
    await adminLogin(page);
    await expect(page.getByText('Paid orders')).toBeVisible();
    await adminNav(page, 'Orders');
    const row = page.getByRole('row').filter({ hasText: 'Ali Ahmad' });
    await expect(row).toContainText('paid');
    await expect(row).toContainText('LY6');

    await adminNav(page, 'Deliveries');
    await page.getByRole('button', { name: /Group paid orders by building/ }).click();
    const card = page
      .locator('div.rounded-xl')
      .filter({ has: page.getByRole('heading', { name: 'LY6' }) });
    await expect(card).toContainText('2 × Chicken Rice');
    await card.getByRole('button', { name: 'MARK DELIVERED' }).click();
    await page.getByRole('button', { name: 'Yes, mark delivered' }).click();
    await expect(card).toContainText(/Delivered/);
    await expect(card.getByRole('button', { name: 'MARK DELIVERED' })).toHaveCount(0);

    await page.goto(orderUrl);
    await expect(page.getByText(/Please collect from the LY6 lobby/)).toBeVisible();
  });

  test('admin price change and sold-out toggle reach the customer menu in real time', async ({
    browser,
  }) => {
    const customer = await browser.newPage();
    await customer.goto(`${CUSTOMER}/menu`);
    const mee = customer.getByTestId('menu-item').filter({ hasText: 'Mee Goreng' });
    await expect(mee).toContainText('RM9.00');

    const adminPage = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    await adminLogin(adminPage);
    await adminNav(adminPage, 'Menu Management');
    const row = adminPage.getByRole('row').filter({ hasText: 'Mee Goreng' });
    await row.getByRole('button', { name: 'Edit' }).click();
    await adminPage.getByLabel('Price (RM)').fill('9.50');
    await adminPage.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(mee).toContainText('RM9.50');

    await row.getByRole('button', { name: 'Stock' }).click();
    await adminPage.getByLabel('Adjustment').selectOption('mark_sold_out');
    await adminPage.getByLabel('Reason').fill('Ran out');
    await adminPage.getByRole('button', { name: 'Mark sold out' }).click();
    await expect(mee).toContainText('SOLD OUT');

    await adminNav(adminPage, 'Audit Logs');
    await expect(adminPage.getByText('Menu price changed')).toBeVisible();
    await expect(adminPage.getByText('Inventory marked sold out')).toBeVisible();
  });

  test('closing the session blocks checkout', async ({ browser }) => {
    const adminPage = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    await adminLogin(adminPage);
    await adminNav(adminPage, 'Ordering Sessions');
    const lunch = adminPage
      .locator('div.rounded-xl')
      .filter({ hasText: /^Lunch/ })
      .first();
    await lunch.getByRole('button', { name: 'Close now' }).click();
    await adminPage.getByRole('button', { name: 'Close now' }).last().click();
    await expect(lunch).toContainText('closed');

    const customer = await browser.newPage();
    await customer.goto(`${CUSTOMER}/menu`);
    await expect(customer.getByText(/Ordering is closed/)).toBeVisible();
    await expect(
      customer.getByTestId('menu-item').first().getByRole('button', { name: 'Add' }),
    ).toHaveCount(0);
  });

  test('unauthenticated users cannot reach the admin dashboard', async ({ page }) => {
    await page.goto(`${ADMIN}/orders`);
    await expect(page).toHaveURL(/\/admin\/login$/);
    await page.getByLabel('Email').fill(OWNER.email);
    await page.getByLabel('Password').fill('wrong-password');
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page.getByText('Incorrect email or password.')).toBeVisible();
  });
});
